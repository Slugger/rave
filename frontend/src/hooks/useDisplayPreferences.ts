"use client";

import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { apiGet, apiPut } from "@/lib/api";
import type { AnimationMode } from "@/lib/motion/config";
import type { SwipeAction } from "@/lib/swipe";

export interface DisplayPreferences {
  density: "compact" | "comfortable";
  theme: "light" | "dark" | "system";
  language: string;
  compose_format: "html" | "text";
  animation_mode?: AnimationMode | null;
  deep_index: boolean;
  updated_at: string;
  mobile_nav_style?: string | null;
  mobile_nav_tabs?: string | null;
  mobile_compose?: string | null;
  /** What swiping a message row right / left does on a phone (lib/swipe.ts). */
  swipe_right?: SwipeAction;
  swipe_left?: SwipeAction;
  /** Seconds to wait before actually sending (0 = send immediately). */
  undo_send_delay: number;
  /** How dates are written: the browser's way or ISO (2026-12-03 14:00). */
  date_format?: "browser" | "iso";
  /** Colour palette (lib/palette.ts) and the custom palette's accent and tone. */
  palette?: string;
  custom_accent?: string;
  custom_tint?: string;
}

interface UpdateDisplayPreferences {
  density?: "compact" | "comfortable";
  theme?: "light" | "dark" | "system";
  language?: string;
  compose_format?: "html" | "text";
  animation_mode?: AnimationMode | null;
  deep_index?: boolean;
  mobile_nav_style?: string | null;
  mobile_nav_tabs?: string | null;
  mobile_compose?: string | null;
  swipe_right?: SwipeAction;
  swipe_left?: SwipeAction;
  undo_send_delay?: number;
  date_format?: "browser" | "iso";
  palette?: string;
  custom_accent?: string;
  custom_tint?: string;
}

/** Safely parse the mobile_nav_tabs JSON array. Malformed input returns []. */
export function parseMobileNavTabs(raw: string | null | undefined): string[] {
  try {
    return JSON.parse(raw ?? "[]");
  } catch {
    return [];
  }
}

export function useDisplayPreferences() {
  return useQuery({
    queryKey: ["display-preferences"],
    queryFn: () => apiGet<DisplayPreferences>("/settings/display"),
  });
}

export function useUpdateDisplayPreferences() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: UpdateDisplayPreferences) =>
      apiPut<DisplayPreferences>(
        "/settings/display",
        data as Record<string, unknown>,
      ),
    onSuccess: (result) => {
      queryClient.setQueryData(["display-preferences"], result);
    },
  });
}
