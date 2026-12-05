import { useCallback, useEffect, useState } from "react";

export type ColorMode = "light" | "dark" | "system";

const STORAGE_KEY = "ep-mode";

function systemDark(): boolean {
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

function applyMode(mode: ColorMode) {
  const dark = mode === "dark" || (mode === "system" && systemDark());
  document.documentElement.setAttribute("data-mode", dark ? "dark" : "light");
  document.documentElement.style.colorScheme = dark ? "dark" : "light";
}

export function useColorMode() {
  const [mode, setModeState] = useState<ColorMode>(() => {
    const stored = localStorage.getItem(STORAGE_KEY);
    return stored === "light" || stored === "dark" || stored === "system" ? stored : "dark";
  });

  useEffect(() => {
    applyMode(mode);
    localStorage.setItem(STORAGE_KEY, mode);
    if (mode !== "system") return;
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const listener = () => applyMode("system");
    media.addEventListener("change", listener);
    return () => media.removeEventListener("change", listener);
  }, [mode]);

  const setMode = useCallback((next: ColorMode) => setModeState(next), []);
  return { mode, setMode };
}

export const COLOR_MODE_LABELS: Record<ColorMode, string> = {
  light: "浅色",
  dark: "深色",
  system: "跟随系统",
};
