import type { Env, Role, SessionUser } from "../types";
import { all, count, first, run } from "../lib/db";
import {
  hashPassword,
  resolvePbkdf2Iterations,
  sha256Hex,
  randomToken,
  verifyPassword,
} from "../lib/crypto";
import { addDays, nowIso } from "../lib/dates";

/** Isolate-scoped work factor, overridable for the Workers Free CPU budget. */
function passwordIterations(env: Env): number {
  return resolvePbkdf2Iterations(env.PBKDF2_ITERATIONS);
}

export interface UserRecord extends SessionUser {
  password_hash: string;
  bio: string;
  last_login_at: string | null;
  created_at: string;
  updated_at: string;
}

export async function countUsers(env: Env): Promise<number> {
  return count(env.DB, "SELECT COUNT(*) AS n FROM users");
}

export async function findByLogin(env: Env, identifier: string): Promise<UserRecord | null> {
  return first<UserRecord>(
    env.DB,
    "SELECT * FROM users WHERE (email = ? OR username = ?) AND status = 'active' LIMIT 1",
    identifier.toLowerCase(),
    identifier,
  );
}

export async function getUser(env: Env, id: number): Promise<UserRecord | null> {
  return first<UserRecord>(env.DB, "SELECT * FROM users WHERE id = ?", id);
}

export async function listUsers(env: Env): Promise<Omit<UserRecord, "password_hash">[]> {
  return all<Omit<UserRecord, "password_hash">>(
    env.DB,
    "SELECT id, username, email, display_name, role, avatar_url, status, bio, last_login_at, created_at, updated_at FROM users ORDER BY id ASC",
  );
}

export async function createUser(
  env: Env,
  input: { username: string; email: string; password: string; displayName?: string; role?: Role },
): Promise<number> {
  const timestamp = nowIso();
  const passwordHash = await hashPassword(input.password, passwordIterations(env));
  const result = await env.DB.prepare(
    `INSERT INTO users (username, email, password_hash, display_name, role, bio, avatar_url, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, '', '', 'active', ?, ?)`,
  )
    .bind(
      input.username,
      input.email.toLowerCase(),
      passwordHash,
      input.displayName || input.username,
      input.role || "administrator",
      timestamp,
      timestamp,
    )
    .run();
  return Number(result.meta.last_row_id ?? 0);
}

/**
 * Creates the very first account only when the database still has no users.
 * The conditional INSERT keeps two concurrent setup requests from both
 * becoming super admins (the check in installSite() alone is a TOCTOU race).
 */
export async function createFirstAdmin(
  env: Env,
  input: { username: string; email: string; password: string; displayName?: string },
): Promise<number | null> {
  const timestamp = nowIso();
  const passwordHash = await hashPassword(input.password, passwordIterations(env));
  const result = await env.DB.prepare(
    `INSERT INTO users (username, email, password_hash, display_name, role, bio, avatar_url, status, created_at, updated_at)
     SELECT ?, ?, ?, ?, 'super_admin', '', '', 'active', ?, ?
     WHERE NOT EXISTS (SELECT 1 FROM users)`,
  )
    .bind(
      input.username,
      input.email.toLowerCase(),
      passwordHash,
      input.displayName || input.username,
      timestamp,
      timestamp,
    )
    .run();
  if (Number(result.meta.changes ?? 0) === 0) return null;
  return Number(result.meta.last_row_id ?? 0) || null;
}

export async function updateUserPassword(env: Env, userId: number, password: string) {
  const hash = await hashPassword(password, passwordIterations(env));
  await run(env.DB, "UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?", hash, nowIso(), userId);
}

export async function updateUser(
  env: Env,
  userId: number,
  input: { displayName?: string; role?: Role; status?: "active" | "suspended" },
): Promise<void> {
  const user = await getUser(env, userId);
  if (!user) throw new Error("用户不存在");
  await run(
    env.DB,
    "UPDATE users SET display_name = ?, role = ?, status = ?, updated_at = ? WHERE id = ?",
    input.displayName ?? user.display_name,
    input.role ?? user.role,
    input.status ?? user.status,
    nowIso(),
    userId,
  );
}

export async function deleteUser(env: Env, userId: number): Promise<void> {
  await run(env.DB, "DELETE FROM users WHERE id = ?", userId);
}

export async function countSuperAdmins(env: Env): Promise<number> {
  return count(env.DB, "SELECT COUNT(*) AS n FROM users WHERE role = 'super_admin' AND status = 'active'");
}

export async function authenticate(
  env: Env,
  identifier: string,
  password: string,
): Promise<UserRecord | null> {
  const user = await findByLogin(env, identifier.trim());
  if (!user) {
    // Equalise the response time: returning immediately for an unknown account
    // makes username enumeration possible by timing alone.
    await hashPassword(password, passwordIterations(env));
    return null;
  }
  const valid = await verifyPassword(password, user.password_hash);
  return valid ? user : null;
}

export async function createSession(
  env: Env,
  user: UserRecord,
  meta: { ip: string; userAgent: string },
): Promise<{ token: string; expiresAt: string }> {
  const token = randomToken(32);
  const tokenHash = await sha256Hex(token);
  const expiresAt = addDays(7);
  await run(
    env.DB,
    "INSERT INTO sessions (id, user_id, token_hash, ip, user_agent, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    crypto.randomUUID(),
    user.id,
    tokenHash,
    meta.ip,
    meta.userAgent.slice(0, 300),
    expiresAt,
    nowIso(),
  );
  await run(env.DB, "UPDATE users SET last_login_at = ? WHERE id = ?", nowIso(), user.id);
  return { token, expiresAt };
}

/**
 * The admin SPA fires a dozen API calls in parallel on load; without this the
 * same session row is fetched once per call. Only concurrent requests share a
 * promise, so a revoked session is never served from a stale cache.
 */
const sessionInflight = new Map<string, Promise<SessionUser | null>>();

export async function getUserBySession(env: Env, token: string): Promise<SessionUser | null> {
  if (!token) return null;
  const tokenHash = await sha256Hex(token);
  const pending = sessionInflight.get(tokenHash);
  if (pending) return pending;
  const promise = loadSessionUser(env, token, tokenHash);
  sessionInflight.set(tokenHash, promise);
  const clear = () => sessionInflight.delete(tokenHash);
  promise.then(clear, clear);
  return promise;
}

async function loadSessionUser(env: Env, token: string, tokenHash: string): Promise<SessionUser | null> {
  const row = await first<SessionUser & { expires_at: string }>(
    env.DB,
    `SELECT u.id, u.username, u.email, u.display_name, u.role, u.avatar_url, u.status, s.expires_at
     FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ? AND u.status = 'active' LIMIT 1`,
    tokenHash,
  );
  if (!row) return null;
  if (new Date(row.expires_at).getTime() < Date.now()) {
    await deleteSession(env, token);
    return null;
  }
  return {
    id: row.id,
    username: row.username,
    email: row.email,
    display_name: row.display_name,
    role: row.role,
    avatar_url: row.avatar_url,
    status: row.status,
  };
}

export async function deleteSession(env: Env, token: string): Promise<void> {
  if (!token) return;
  const tokenHash = await sha256Hex(token);
  await run(env.DB, "DELETE FROM sessions WHERE token_hash = ?", tokenHash);
}

export async function deleteUserSessions(env: Env, userId: number, exceptToken?: string): Promise<void> {
  if (exceptToken) {
    const tokenHash = await sha256Hex(exceptToken);
    await run(env.DB, "DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?", userId, tokenHash);
    return;
  }
  await run(env.DB, "DELETE FROM sessions WHERE user_id = ?", userId);
}

export async function cleanupSessions(env: Env): Promise<void> {
  await run(env.DB, "DELETE FROM sessions WHERE expires_at < ?", nowIso());
}

const ROLE_RANK: Record<Role, number> = {
  super_admin: 100,
  administrator: 80,
  editor: 60,
  author: 40,
  contributor: 20,
};

export function roleAtLeast(role: Role, required: Role): boolean {
  return ROLE_RANK[role] >= ROLE_RANK[required];
}

export function canManageUsers(role: Role): boolean {
  return role === "super_admin" || role === "administrator";
}

export function canPublish(role: Role): boolean {
  return roleAtLeast(role, "author");
}

export function canEditOthersContent(role: Role): boolean {
  return roleAtLeast(role, "editor");
}

export function canManageSystem(role: Role): boolean {
  return role === "super_admin" || role === "administrator";
}
