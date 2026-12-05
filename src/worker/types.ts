export interface Env {
  DB: D1Database;
  CACHE?: KVNamespace;
  STORAGE?: R2Bucket;
  ASSETS: Fetcher;
  ENVIRONMENT?: string;
  SITE_URL?: string;
  /**
   * PBKDF2 work factor. Defaults to 150,000 (secure, ~110ms native CPU).
   * Workers Free allows 10ms per invocation, so a free-plan deployment should
   * set ~10,000 and accept weaker offline resistance.
   */
  PBKDF2_ITERATIONS?: string;
}

export interface Variables {
  user: SessionUser | null;
  requestId: string;
}

export type Role = "super_admin" | "administrator" | "editor" | "author" | "contributor";

export interface SessionUser {
  id: number;
  username: string;
  email: string;
  display_name: string;
  role: Role;
  avatar_url: string;
  status: string;
}

export type AppBindings = { Bindings: Env; Variables: Variables };
