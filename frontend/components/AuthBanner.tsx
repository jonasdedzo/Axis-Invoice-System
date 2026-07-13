"use client";

import { useAuth } from "@/contexts/AuthContext";

export function AuthBanner() {
  const { user, loading } = useAuth();
  if (loading || user) return null;
  return (
    <div className="bg-amber-100 border-b border-amber-300 text-amber-900 px-4 py-2 text-center text-sm">
      Not authenticated. Please sign in to access the API.
    </div>
  );
}
