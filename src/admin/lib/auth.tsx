import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { api, setUnauthorizedHandler } from "./api";
import type { AdminUser, MeResponse } from "./types";

interface AuthState {
  loading: boolean;
  initialized: boolean;
  user: AdminUser | null;
  version: string;
  capabilities: { kv: boolean; r2: boolean };
  refresh: () => Promise<void>;
  login: (identifier: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

const EMPTY_CAPABILITIES = { kv: false, r2: false };

export function AuthProvider({ children }: { children: ReactNode }) {
  const [loading, setLoading] = useState(true);
  const [initialized, setInitialized] = useState(true);
  const [user, setUser] = useState<AdminUser | null>(null);
  const [version, setVersion] = useState("1.0.0");
  const [capabilities, setCapabilities] = useState(EMPTY_CAPABILITIES);

  const apply = useCallback((me: MeResponse) => {
    setInitialized(me.initialized);
    setUser(me.user);
    setVersion(me.version);
    setCapabilities(me.capabilities ?? EMPTY_CAPABILITIES);
  }, []);

  const refresh = useCallback(async () => {
    try {
      const me = await api<MeResponse>("/auth/me");
      apply(me);
    } catch {
      // Keep the app usable; the API client handles 401 redirects.
    } finally {
      setLoading(false);
    }
  }, [apply]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setUser(null);
    });
    return () => setUnauthorizedHandler(null);
  }, []);

  const login = useCallback(
    async (identifier: string, password: string) => {
      await api("/auth/login", { body: { identifier, password } });
      await refresh();
    },
    [refresh],
  );

  const logout = useCallback(async () => {
    try {
      await api("/auth/logout", { method: "POST" });
    } finally {
      setUser(null);
    }
  }, []);

  const value = useMemo<AuthState>(
    () => ({ loading, initialized, user, version, capabilities, refresh, login, logout }),
    [loading, initialized, user, version, capabilities, refresh, login, logout],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used inside AuthProvider");
  return context;
}
