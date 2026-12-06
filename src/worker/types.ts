export interface Env {
  DB: D1Database;
  CACHE?: KVNamespace;
  STORAGE?: R2Bucket;
  ASSETS: Fetcher;
  ENVIRONMENT?: string;
  SITE_URL?: string;
  /**
   * PBKDF2 work factor. Defaults to 10,000 (~5.7ms) so a Free-plan deployment
   * stays inside the 10ms CPU budget; paid plans should raise it to 150,000
   * (~90ms) for stronger offline resistance. Stored hashes carry their own
   * iteration count, so raising it later does not invalidate old passwords.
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
