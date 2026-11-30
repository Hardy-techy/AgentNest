"use client";

import { useSyncExternalStore } from "react";
import { Moon, Sun } from "lucide-react";
import { Button } from "@/components/ui/button";

function subscribe(onChange: () => void) {
  function syncTheme(event: StorageEvent) {
    if (event.key !== "agentnest-theme" && event.key !== null) return;
    document.documentElement.dataset.theme =
      event.newValue === "dark" ? "dark" : "light";
    onChange();
  }
  window.addEventListener("agentnest-theme-change", onChange);
  window.addEventListener("storage", syncTheme);
  return () => {
    window.removeEventListener("agentnest-theme-change", onChange);
    window.removeEventListener("storage", syncTheme);
  };
}

export function ThemeToggle() {
  const dark = useSyncExternalStore(
    subscribe,
    () => document.documentElement.dataset.theme === "dark",
    () => false,
  );
  function toggleTheme() {
    const theme =
      document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem("agentnest-theme", theme);
    } catch {}
    window.dispatchEvent(new Event("agentnest-theme-change"));
  }
  return (
    <Button
      type="button"
      variant="outline"
      size="icon"
      className="theme-toggle"
      aria-label="Dark mode"
      aria-pressed={dark}
      onClick={toggleTheme}
    >
      {dark ? <Sun aria-hidden="true" /> : <Moon aria-hidden="true" />}
    </Button>
  );
}
