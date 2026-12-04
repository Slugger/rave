"use client";

import { useCallback } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useUpdateDisplayPreferences } from "@/hooks/useDisplayPreferences";
import { applyConversationView } from "@/lib/layoutPrefs";
import { useUiStore, type ReadingPanePosition } from "@/stores/useUiStore";
import { translate } from "@/lib/i18n/runtime";

/**
 * Change the layout settings: applied here at once, and saved with the
 * account so other devices follow (PreferencesLoader applies them there).
 */
export function useLayoutPrefs() {
  const queryClient = useQueryClient();
  const updatePrefs = useUpdateDisplayPreferences();
  const onError = useCallback((e: Error) => toast.error(translate("errors")("updateFailed", { error: e.message })), []);
  const { mutate } = updatePrefs;

  const setReadingPane = useCallback(
    (reading_pane: ReadingPanePosition) => {
      useUiStore.getState().setReadingPane(reading_pane);
      mutate({ reading_pane }, { onError });
    },
    [mutate, onError],
  );

  const setConversationView = useCallback(
    (conversation_view: boolean) => {
      applyConversationView(queryClient, conversation_view);
      mutate({ conversation_view }, { onError });
    },
    [mutate, onError, queryClient],
  );

  const setMarkReadDelay = useCallback(
    (mark_read_delay: number) => {
      useUiStore.getState().setMarkReadDelay(mark_read_delay);
      mutate({ mark_read_delay }, { onError });
    },
    [mutate, onError],
  );

  return { setReadingPane, setConversationView, setMarkReadDelay };
}
