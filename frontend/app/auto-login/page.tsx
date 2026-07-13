"use client";

import { useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { setStoredToken, fetchCurrentUser } from "@/lib/auth";

/**
 * /auto-login?token=xxx
 *
 * This page is used when ICS is embedded inside AXIS via an iframe.
 * AXIS generates an ICS JWT and passes it as a query parameter.
 * This page stores the token in localStorage and redirects to /overview.
 *
 * No user interaction needed – fully automatic.
 */
export default function AutoLoginPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [status, setStatus] = useState<"loading" | "error">("loading");

  useEffect(() => {
    async function autoAuth() {
      const token = searchParams.get("token");
      if (!token) {
        setStatus("error");
        return;
      }

      // Store the token
      setStoredToken(token);

      // Verify it works
      const user = await fetchCurrentUser();
      if (!user) {
        setStatus("error");
        return;
      }

      // Success – redirect to overview
      router.replace("/overview");
    }

    autoAuth();
  }, [searchParams, router]);

  if (status === "error") {
    return (
      <div style={{
        display: "flex", alignItems: "center", justifyContent: "center",
        minHeight: "100vh", fontFamily: "system-ui, sans-serif",
      }}>
        <div style={{ textAlign: "center" }}>
          <p style={{ fontSize: 16, color: "#666" }}>Authentication failed. Redirecting to login...</p>
        </div>
      </div>
    );
  }

  return (
    <div style={{
      display: "flex", alignItems: "center", justifyContent: "center",
      minHeight: "100vh", fontFamily: "system-ui, sans-serif",
    }}>
      <div style={{ textAlign: "center" }}>
        <div style={{
          width: 36, height: 36, border: "3px solid #e0e0e0",
          borderTopColor: "#2563eb", borderRadius: "50%",
          animation: "spin 0.8s linear infinite", margin: "0 auto 16px",
        }} />
        <p style={{ fontSize: 14, color: "#888" }}>Authenticating...</p>
        <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
      </div>
    </div>
  );
}
