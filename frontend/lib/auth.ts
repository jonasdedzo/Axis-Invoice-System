/**
 * Simple JWT auth: token stored in localStorage, role from GET /api/v1/auth/me.
 */

export type Role = "admin" | "read_only";

export interface CurrentUser {
  user_id: string;
  role: Role;
  email?: string | null;
}

const TOKEN_KEY = "ics_token";

export function getStoredToken(): string | null {
  if (typeof window === "undefined") return null;
  return localStorage.getItem(TOKEN_KEY);
}

export function setStoredToken(token: string): void {
  if (typeof window === "undefined") return;
  localStorage.setItem(TOKEN_KEY, token);
  document.cookie = `${TOKEN_KEY}=${token}; path=/; max-age=${60 * 60 * 24 * 7}; SameSite=Lax`;
}

export function clearStoredToken(): void {
  if (typeof window === "undefined") return;
  localStorage.removeItem(TOKEN_KEY);
  document.cookie = `${TOKEN_KEY}=; path=/; max-age=0`;
}

export async function getApiAuthToken(): Promise<string | null> {
  return getStoredToken();
}

const getApiBase = () => process.env.NEXT_PUBLIC_API_URL || "/ics";

export async function fetchCurrentUser(): Promise<CurrentUser | null> {
  const token = getStoredToken();
  if (!token) return null;
  const base = getApiBase();
  const url = base ? `${base.replace(/\/$/, "")}/api/v1/auth/me` : "/api/v1/auth/me";
  try {
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) {
      if (res.status === 401) clearStoredToken();
      return null;
    }
    const data = (await res.json()) as CurrentUser;
    return data.role ? data : null;
  } catch {
    return null;
  }
}

export function isAdmin(role: Role | null): boolean {
  return role === "admin";
}
