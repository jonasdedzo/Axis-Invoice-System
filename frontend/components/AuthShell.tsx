"use client";

import { usePathname } from "next/navigation";
import { ReactNode } from "react";

interface AuthShellProps {
  navigation: ReactNode;
  children: ReactNode;
}

export function AuthShell({ navigation, children }: AuthShellProps) {
  const pathname = usePathname();
  const isLoginPage = pathname === "/login" || pathname === "/auto-login" || pathname.startsWith("/auth");

  if (isLoginPage) {
    return <>{children}</>;
  }

  return (
    <>
      {navigation}
      {children}
    </>
  );
}
