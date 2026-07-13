"use client";
import { useEffect } from "react";

/**
 * ThemeSync - Reads Axis app's theme from localStorage ('axis-theme')
 * and applies it to the ICS HTML element as both data-theme attribute
 * and .dark class (for Tailwind CSS dark: variants).
 */
export function ThemeSync() {
  useEffect(() => {
    const applyTheme = (theme: string) => {
      const root = document.documentElement;
      root.setAttribute("data-theme", theme);
      if (theme === "dark") {
        root.classList.add("dark");
      } else {
        root.classList.remove("dark");
      }
    };

    // Apply on initial load
    const stored = localStorage.getItem("axis-theme") || "dark";
    applyTheme(stored);

    // Listen for cross-tab changes when user switches theme in Axis
    const handleStorage = (e: StorageEvent) => {
      if (e.key === "axis-theme" && e.newValue) {
        applyTheme(e.newValue);
      }
    };
    window.addEventListener("storage", handleStorage);

    // Also poll every 2 seconds to catch same-tab theme changes
    // (StorageEvent doesn't fire for same-tab changes)
    const interval = setInterval(() => {
      const current = localStorage.getItem("axis-theme") || "dark";
      const existing = document.documentElement.getAttribute("data-theme");
      if (current !== existing) {
        applyTheme(current);
      }
    }, 2000);

    return () => {
      window.removeEventListener("storage", handleStorage);
      clearInterval(interval);
    };
  }, []);

  return null;
}
