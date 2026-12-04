"use client";

import { useCallback } from "react";
import { toast } from "sonner";
import { useUpdateDisplayPreferences } from "@/hooks/useDisplayPreferences";

export type PrefsPatch = Parameters<ReturnType<typeof useUpdateDisplayPreferences>["mutate"]>[0];

/** Save some display preferences, with a toast when it fails. */
export function useSavePrefs() {
  const update = useUpdateDisplayPreferences();
  return useCallback(
    (patch: PrefsPatch, onSuccess?: () => void) =>
      update.mutate(patch, {
        onSuccess,
        onError: (e) => toast.error(`Failed to update: ${e.message}`),
      }),
    [update],
  );
}
