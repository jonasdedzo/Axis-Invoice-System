"use client";

import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { fetchCurrentUser, clearStoredToken, type CurrentUser } from "@/lib/auth";

type AuthState = {
  user: CurrentUser | null;
  loading: boolean;
  refetch: () => Promise<void>;
  signOut: () => void;
  isAdmin: boolean;
  isReadOnly: boolean;
};

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [loading, setLoading] = useState(true);
  const router = useRouter();
  const pathname = usePathname();

  const refetch = useCallback(async () => {
    setLoading(true);
    try {
      const u = await fetchCurrentUser();
      setUser(u);
    } catch {
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  const signOut = useCallback(() => {
    clearStoredToken();
    setUser(null);
    router.push("/login");
  }, [router]);

  useEffect(() => {
    refetch();
  }, [refetch]);

  useEffect(() => {
    if (!loading && !user && pathname !== "/login" && pathname !== "/auto-login") {
      router.push("/login");
    }
  }, [loading, user, pathname, router]);

  const value: AuthState = {
    user,
    loading,
    refetch,
    signOut,
    isAdmin: user?.role === "admin",
    isReadOnly: user?.role === "read_only",
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    return {
      user: null,
      loading: true,
      refetch: async () => {},
      signOut: () => {},
      isAdmin: false,
      isReadOnly: true,
    };
  }
  return ctx;
}
