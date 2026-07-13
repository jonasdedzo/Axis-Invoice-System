"use client";

import React, { createContext, useContext, useEffect, useState } from "react";
import { fetchCurrentUser, clearStoredToken, type CurrentUser } from "@/lib/auth";

interface AuthContextValue {
  user: CurrentUser | null;
  isAdmin: boolean;
  isLoading: boolean;
  logout: () => void;
  signOut: () => void;
  refresh: () => Promise<void>;
  refetch: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue>({
  user: null,
  isAdmin: false,
  isLoading: true,
  logout: () => {},
  signOut: () => {},
  refresh: async () => {},
  refetch: async () => {},
});

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  const refresh = async () => {
    const currentUser = await fetchCurrentUser();
    setUser(currentUser);
    setIsLoading(false);
  };

  useEffect(() => {
    refresh();
  }, []);

  const signOut = () => {
    clearStoredToken();
    setUser(null);
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        isAdmin: user?.role === "admin",
        isLoading,
        logout: signOut,
        signOut,
        refresh,
        refetch: refresh,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  return useContext(AuthContext);
}
