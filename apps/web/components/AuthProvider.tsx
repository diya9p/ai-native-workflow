"use client";

import { createContext, useCallback, useContext, useEffect, useState } from "react";
import type { User } from "@/lib/api";
import { api, redirectToLogin, session } from "@/lib/api";

type Status = "loading" | "signed-in" | "signed-out";

interface AuthState {
  user: User | null;
  status: Status;
  /** Saves a new session after log in or sign up. */
  signIn: (token: string, user: User) => void;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthState>({
  user: null,
  status: "loading",
  signIn: () => undefined,
  signOut: async () => undefined,
});

/** Knows who is signed in, for the whole app. The session token lives in localStorage. */
export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [status, setStatus] = useState<Status>("loading");

  useEffect(() => {
    if (!session.get()) {
      setStatus("signed-out");
      return;
    }
    api
      .me()
      .then(({ user }) => {
        setUser(user);
        setStatus("signed-in");
      })
      .catch(() => setStatus("signed-out"));
  }, []);

  const signIn = useCallback((token: string, next: User) => {
    session.set(token);
    setUser(next);
    setStatus("signed-in");
  }, []);

  const signOut = useCallback(async () => {
    await api.logout().catch(() => undefined);
    session.clear();
    // Navigate before updating state, so protected pages don't bounce to /login first.
    window.location.assign("/");
  }, []);

  return <AuthContext.Provider value={{ user, status, signIn, signOut }}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext);

/** For pages behind log in: sends signed-out visitors to /login and reports when the user is known. */
export function useRequireAuth(): AuthState {
  const auth = useAuth();
  useEffect(() => {
    if (auth.status === "signed-out") redirectToLogin();
  }, [auth.status]);
  return auth;
}
