import { createContext, useContext, useEffect, useState, useCallback, type ReactNode } from "react";
import type { AuthUser } from "../lib/api";
import * as api from "../lib/api";

interface AuthContextType {
  user: AuthUser | null;
  token: string | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  register: (email: string, username: string, password: string, displayName?: string) => Promise<void>;
  logout: () => void;
  refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [token, setToken] = useState<string | null>(localStorage.getItem("p5agent_token"));
  const [loading, setLoading] = useState(!!token);

  const refreshUser = useCallback(async () => {
    try {
      const me = await api.getMe();
      setUser(me);
    } catch {
      setUser(null);
      setToken(null);
      localStorage.removeItem("p5agent_token");
    }
  }, []);

  useEffect(() => {
    if (token) {
      refreshUser().finally(() => setLoading(false));
    } else {
      setLoading(false);
    }
  }, [token, refreshUser]);

  const loginFn = useCallback(async (email: string, password: string) => {
    const resp = await api.login(email, password);
    localStorage.setItem("p5agent_token", resp.token);
    setToken(resp.token);
    setUser(resp.user);
  }, []);

  const registerFn = useCallback(
    async (email: string, username: string, password: string, displayName?: string) => {
      const resp = await api.register(email, username, password, displayName);
      localStorage.setItem("p5agent_token", resp.token);
      setToken(resp.token);
      setUser(resp.user);
    },
    []
  );

  const logout = useCallback(() => {
    localStorage.removeItem("p5agent_token");
    setToken(null);
    setUser(null);
  }, []);

  return (
    <AuthContext.Provider value={{ user, token, loading, login: loginFn, register: registerFn, logout, refreshUser }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextType {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
