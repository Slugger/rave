"use client";

import { useCallback, useState } from "react";
import { toast } from "sonner";
import { useUiStore } from "@/stores/useUiStore";
import {
  useBulkUpdateFlags,
  useBulkMoveMessages,
  useBulkDeleteMessages,
} from "@/hooks/useMessages";
import { useFolders } from "@/hooks/useFolders";
import { useTags, useBulkAddTag } from "@/hooks/useTags";
import { useSnoozedFolder } from "@/hooks/useSnooze";
import { useSnoozeWithUndo, useUnsnoozeNow } from "./SnoozeMenu";
import { useTranslations } from "@/lib/i18n";
import { useShortcutHandlers } from "@/lib/shortcuts/handlers";
import { findSpecialFolder } from "@/lib/swipe";
import type { BulkMessageOpResponse } from "@/types/generated/BulkMessageOpResponse";

/** What the keyboard shortcuts open in whichever selection bar is showing. */
export type BulkMenuOpeners = {
  openMove: () => void;
  openTags: () => void;
  openSnooze: () => void;
};

/**
 * The actions on the selected messages, shared by the desktop's bar above the
 * list and the phone's selection app bar. It also answers the keyboard
 * shortcuts while there is a selection, so only one of the two bars may be
 * mounted at a time.
 */
export function useBulkActions(openers: BulkMenuOpeners) {
  const t = useTranslations("bulk");
  const selectedUids = useUiStore((s) => s.selectedMessageUids);
  const activeFolder = useUiStore((s) => s.activeFolder);
  const clearBulkSelection = useUiStore((s) => s.clearBulkSelection);
  const selectedMessageUid = useUiStore((s) => s.selectedMessageUid);
  const selectMessage = useUiStore((s) => s.selectMessage);

  const bulkUpdateFlags = useBulkUpdateFlags();
  const bulkMoveMessages = useBulkMoveMessages();
  const bulkDeleteMessages = useBulkDeleteMessages();
  const bulkAddTag = useBulkAddTag();
  const snoozedFolder = useSnoozedFolder();
  const snoozeWithUndo = useSnoozeWithUndo();
  const unsnoozeNow = useUnsnoozeNow();

  const { data: foldersData } = useFolders();
  const folders = foldersData?.folders ?? [];
  const { data: tagsData } = useTags();
  const allTags = tagsData?.tags ?? [];

  const [isBusy, setIsBusy] = useState(false);

  const runBulkAction = useCallback(
    async (action: () => Promise<BulkMessageOpResponse>) => {
      setIsBusy(true);
      try {
        const result = await action();
        if (result.failed_uids.length > 0) {
          toast.warning(t("skipped", { count: result.failed_uids.length }));
        }
      } finally {
        setIsBusy(false);
        clearBulkSelection();
      }
    },
    [clearBulkSelection, t],
  );

  const setSeen = useCallback(
    (add: boolean) => {
      runBulkAction(() =>
        bulkUpdateFlags.mutateAsync({ folder: activeFolder, uids: selectedUids, flags: ["\\Seen"], add }),
      );
    },
    [runBulkAction, bulkUpdateFlags, activeFolder, selectedUids],
  );
  const handleMarkRead = useCallback(() => setSeen(true), [setSeen]);
  const handleMarkUnread = useCallback(() => setSeen(false), [setSeen]);

  const handleStar = useCallback(() => {
    runBulkAction(() =>
      bulkUpdateFlags.mutateAsync({ folder: activeFolder, uids: selectedUids, flags: ["\\Flagged"], add: true }),
    );
  }, [runBulkAction, bulkUpdateFlags, activeFolder, selectedUids]);

  // If the message open in the reading pane leaves this folder, close it.
  const closeOpenIfSelected = useCallback(() => {
    if (selectedMessageUid !== null && selectedUids.includes(selectedMessageUid)) {
      selectMessage(null);
    }
  }, [selectedMessageUid, selectedUids, selectMessage]);

  const handleDelete = useCallback(() => {
    closeOpenIfSelected();
    runBulkAction(() => bulkDeleteMessages.mutateAsync({ folder: activeFolder, uids: selectedUids }));
  }, [closeOpenIfSelected, runBulkAction, bulkDeleteMessages, activeFolder, selectedUids]);

  const handleMoveTo = useCallback(
    (targetFolder: string) => {
      closeOpenIfSelected();
      runBulkAction(() =>
        bulkMoveMessages.mutateAsync({ fromFolder: activeFolder, toFolder: targetFolder, uids: selectedUids }),
      );
    },
    [closeOpenIfSelected, runBulkAction, bulkMoveMessages, activeFolder, selectedUids],
  );

  const archiveFolder = findSpecialFolder(folders, "archive");
  const canArchive = !!archiveFolder && activeFolder !== archiveFolder;
  const handleArchive = useCallback(() => {
    if (archiveFolder && activeFolder !== archiveFolder) handleMoveTo(archiveFolder);
  }, [archiveFolder, activeFolder, handleMoveTo]);

  const handleBulkTag = useCallback(
    (tagId: string) => {
      bulkAddTag.mutate({ tagId, messages: selectedUids.map((uid) => ({ uid, folder: activeFolder })) });
    },
    [bulkAddTag, selectedUids, activeFolder],
  );

  const canSnooze = activeFolder !== "Trash";
  const canUnsnooze = activeFolder === snoozedFolder;
  const handleSnooze = useCallback(
    (at: Date) => snoozeWithUndo(activeFolder, selectedUids, at, clearBulkSelection),
    [snoozeWithUndo, activeFolder, selectedUids, clearBulkSelection],
  );
  const handleUnsnooze = useCallback(() => {
    unsnoozeNow(selectedUids);
    clearBulkSelection();
  }, [unsnoozeNow, selectedUids, clearBulkSelection]);

  // The keyboard shortcuts act on the selection while there is one.
  const { openMove, openTags, openSnooze } = openers;
  useShortcutHandlers("bulk", {
    markRead: handleMarkRead,
    markUnread: handleMarkUnread,
    star: handleStar,
    delete: handleDelete,
    archive: handleArchive,
    moveTo: openMove,
    label: openTags,
    snooze: () => {
      if (canSnooze) openSnooze();
    },
  });

  return {
    selectedUids,
    activeFolder,
    folders,
    allTags,
    isBusy,
    clearBulkSelection,
    handleMarkRead,
    handleMarkUnread,
    handleStar,
    handleDelete,
    handleMoveTo,
    handleArchive,
    canArchive,
    handleBulkTag,
    canSnooze,
    canUnsnooze,
    handleSnooze,
    handleUnsnooze,
  };
}
