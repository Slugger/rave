"use client";

import { useMemo } from "react";
import { useUiStore } from "@/stores/useUiStore";
import { formatBinding, isMacPlatform } from "./engine";
import { resolveBindings, type ShortcutAction, type ShortcutBindings } from "./presets";

/** The keys of the shortcut set in use. */
export function useShortcutBindings(): ShortcutBindings {
  const preset = useUiStore((s) => s.shortcutPreset);
  return useMemo(() => resolveBindings(preset), [preset]);
}

/** The first key of an action as plain text for a tooltip ("B", "Ctrl+Enter"), or null when it has none. */
export function shortcutHint(bindings: ShortcutBindings, action: ShortcutAction, mac = isMacPlatform()): string | null {
  const first = bindings[action]?.[0];
  if (!first) return null;
  return formatBinding(first, mac)
    .map((caps) => caps.join("+"))
    .join(" ");
}
