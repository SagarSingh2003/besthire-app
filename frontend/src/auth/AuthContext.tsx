import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { AUTH_EXPIRED_EVENT, setAuthToken } from '../api/client';
import { authApi } from '../api/endpoints';
import type { User } from '../api/types';
import { AuthContext, type AuthContextValue } from './context';

const STORAGE_KEY = 'besthire.session';

interface Session {
  token: string;
  user: User;
  remember: boolean;
}

function readStoredSession(): Session | null {
  try {
    const local = localStorage.getItem(STORAGE_KEY);
    const raw = local ?? sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<Session>;
    if (!parsed.token || !parsed.user?.id || !parsed.user.role) return null;
    return {
      token: parsed.token,
      user: parsed.user as User,
      remember: local !== null,
    };
  } catch {
    return null;
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(() => {
    const stored = readStoredSession();
    // Set the token synchronously so the first child effects already send it.
    setAuthToken(stored?.token ?? null);
    return stored;
  });
  const [ready, setReady] = useState(false);

  const persist = useCallback((next: Session | null) => {
    setSession(next);
    setAuthToken(next?.token ?? null);
    localStorage.removeItem(STORAGE_KEY);
    sessionStorage.removeItem(STORAGE_KEY);
    if (!next) return;
    const storage = next.remember ? localStorage : sessionStorage;
    storage.setItem(STORAGE_KEY, JSON.stringify({ token: next.token, user: next.user }));
  }, []);

  const logout = useCallback(() => persist(null), [persist]);

  // Re-validate a stored token once on boot (it may have expired).
  useEffect(() => {
    const stored = readStoredSession();
    if (!stored) {
      setReady(true);
      return;
    }
    let cancelled = false;
    authApi
      .me()
      .then(({ user }) => {
        if (!cancelled) persist({ token: stored.token, user, remember: stored.remember });
      })
      .catch(() => {
        if (!cancelled) persist(null);
      })
      .finally(() => {
        if (!cancelled) setReady(true);
      });
    return () => {
      cancelled = true;
    };
  }, [persist]);

  // Any 401 from the API drops the session.
  useEffect(() => {
    const onExpired = () => logout();
    window.addEventListener(AUTH_EXPIRED_EVENT, onExpired);
    return () => window.removeEventListener(AUTH_EXPIRED_EVENT, onExpired);
  }, [logout]);

  const login = useCallback(
    async (email: string, password: string, remember = true) => {
      const response = await authApi.login(email, password);
      persist({ token: response.token, user: response.user, remember });
      return response.user;
    },
    [persist],
  );

  const register = useCallback(
    async (
      input: {
        name: string;
        email: string;
        password: string;
        role: 'CANDIDATE' | 'COMPANY';
      },
      remember = true,
    ) => {
      const response = await authApi.register(input);
      persist({ token: response.token, user: response.user, remember });
      return response.user;
    },
    [persist],
  );

  const value = useMemo<AuthContextValue>(
    () => ({
      user: session?.user ?? null,
      token: session?.token ?? null,
      ready,
      login,
      register,
      logout,
    }),
    [session, ready, login, register, logout],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
