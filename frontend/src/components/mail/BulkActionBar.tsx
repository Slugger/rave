"use client";

import { useState, useRef, useCallback, useMemo } from "react";
import { AnimatePresence } from "framer-motion";
import {
  Mail,
  MailOpen,
  Star,
  Trash2,
  FolderInput,
  Tag,
  X,
  Loader2,
  AlarmClock,
  AlarmClockOff,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useUiStore } from "@/stores/useUiStore";
import { useIsMobile } from "@/hooks/useIsMobile";
import { useClickOutside } from "@/hooks/useClickOutside";
import { createFadeSlideVariants } from "@/lib/motion/variants";
import { AnimatedDiv } from "@/lib/motion/AnimatedDiv";
import { ActionTooltip, ActionTooltipProvider } from "./ActionTooltip";
import { SnoozePicker } from "./SnoozeMenu";
import { useTranslations } from "@/lib/i18n";
import { formatFolderName } from "./FolderTree";
import { useMenuKeyboard } from "@/hooks/useMenuKeyboard";
import { useBulkActions } from "./useBulkActions";

/**
 * The selection's actions above the list on wider screens. Phones show them in
 * the top app bar instead (SelectionAppBar), so the list never moves down.
 */
export function BulkActionBar() {
  const isMobile = useIsMobile();
  return isMobile ? null : <DesktopBulkActionBar />;
}

function DesktopBulkActionBar() {
  const t = useTranslations("bulk");
  const [moveMenuOpen, setMoveMenuOpen] = useState(false);
  const [tagMenuOpen, setTagMenuOpen] = useState(false);
  const [snoozeMenuOpen, setSnoozeMenuOpen] = useState(false);
  const snoozeMenuRef = useRef<HTMLDivElement>(null);
  const moveMenuRef = useRef<HTMLDivElement>(null);
  const tagMenuRef = useRef<HTMLDivElement>(null);

  const {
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
    handleMoveTo: moveTo,
    handleBulkTag: addTag,
    canSnooze,
    canUnsnooze,
    handleSnooze,
    handleUnsnooze,
  } = useBulkActions({
    openMove: useCallback(() => setMoveMenuOpen(true), []),
    openTags: useCallback(() => setTagMenuOpen(true), []),
    openSnooze: useCallback(() => setSnoozeMenuOpen(true), []),
  });

  const effectiveAnimationMode = useUiStore((s) => s.effectiveAnimationMode);
  const barMotionProps = useMemo(() => createFadeSlideVariants(effectiveAnimationMode, "y"), [effectiveAnimationMode]);
  const menuVariants = useMemo(() => createFadeSlideVariants(effectiveAnimationMode, "y"), [effectiveAnimationMode]);

  const closeMoveMenu = useCallback(() => setMoveMenuOpen(false), []);
  const closeTagMenu = useCallback(() => setTagMenuOpen(false), []);
  useClickOutside(moveMenuRef, closeMoveMenu, moveMenuOpen);
  useClickOutside(tagMenuRef, closeTagMenu, tagMenuOpen);
  const closeSnoozeMenu = useCallback(() => setSnoozeMenuOpen(false), []);
  useClickOutside(snoozeMenuRef, closeSnoozeMenu, snoozeMenuOpen);
  useMenuKeyboard(moveMenuRef, moveMenuOpen, closeMoveMenu);
  useMenuKeyboard(tagMenuRef, tagMenuOpen, closeTagMenu);

  const handleMoveTo = (folder: string) => {
    setMoveMenuOpen(false);
    moveTo(folder);
  };
  const handleBulkTag = (tagId: string) => {
    setTagMenuOpen(false);
    addTag(tagId);
  };

  const hasSelection = selectedUids.length > 0;

  const actionContent = (
    <>
      {/* Selection count */}
      <span className="mr-2 text-sm font-medium text-foreground">
        {t("selected", { count: selectedUids.length })}
      </span>

      {isBusy && (
        <Loader2 className="mr-1 size-4 animate-spin text-muted-foreground" />
      )}

      {/* Mark read */}
      <ActionTooltip label={t("markAsRead")}>
        <button
          type="button"
          aria-label={t("markAsRead")}
          disabled={isBusy}
          onClick={handleMarkRead}
          className={cn(
            "rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-accent active:bg-accent/70 hover:text-foreground",
            "disabled:pointer-events-none disabled:opacity-50",
          )}
        >
          <Mail className="size-4" />
        </button>
      </ActionTooltip>

      {/* Mark unread */}
      <ActionTooltip label={t("markAsUnread")}>
        <button
          type="button"
          aria-label={t("markAsUnread")}
          disabled={isBusy}
          onClick={handleMarkUnread}
          className={cn(
            "rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-accent active:bg-accent/70 hover:text-foreground",
            "disabled:pointer-events-none disabled:opacity-50",
          )}
        >
          <MailOpen className="size-4" />
        </button>
      </ActionTooltip>

      {/* Star */}
      <ActionTooltip label={t("star")}>
        <button
          type="button"
          aria-label={t("star")}
          disabled={isBusy}
          onClick={handleStar}
          className={cn(
            "rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-accent active:bg-accent/70 hover:text-foreground",
            "disabled:pointer-events-none disabled:opacity-50",
          )}
        >
          <Star className="size-4" />
        </button>
      </ActionTooltip>

      {/* Delete */}
      <ActionTooltip label={t("delete")}>
        <button
          type="button"
          aria-label={t("delete")}
          disabled={isBusy}
          onClick={handleDelete}
          className={cn(
            "rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-accent active:bg-accent/70 hover:text-destructive",
            "disabled:pointer-events-none disabled:opacity-50",
          )}
        >
          <Trash2 className="size-4" />
        </button>
      </ActionTooltip>

      {/* Move to folder */}
      <div className="relative" ref={moveMenuRef}>
        <ActionTooltip label={t("moveToFolder")}>
        <button
          type="button"
          aria-label={t("moveToFolder")}
          disabled={isBusy}
          onClick={() => setMoveMenuOpen((prev) => !prev)}
          className={cn(
            "rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-accent active:bg-accent/70 hover:text-foreground",
            "disabled:pointer-events-none disabled:opacity-50",
            moveMenuOpen && "bg-accent text-foreground",
          )}
        >
          <FolderInput className="size-4" />
        </button>
        </ActionTooltip>

        <AnimatePresence>
          {moveMenuOpen && (
          <AnimatedDiv
            variants={menuVariants}
            initial="initial"
            animate="animate"
            exit="exit"
            className="absolute left-0 top-full z-50 mt-1 min-w-[160px] rounded-md border border-border bg-popover py-1 shadow-md"
          >
            {folders
              .filter((f) => f.name !== activeFolder)
              .map((f) => (
                <button
                  key={f.name}
                  type="button"
                  data-menu-item
                  onClick={() => handleMoveTo(f.name)}
                  className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm transition-colors hover:bg-accent active:bg-accent/70"
                >
                  {formatFolderName(f.name)}
                </button>
              ))}
            {folders.filter((f) => f.name !== activeFolder).length === 0 && (
              <span className="block px-3 py-1.5 text-sm text-muted-foreground">
                {t("noOtherFolders")}
              </span>
            )}
          </AnimatedDiv>
          )}
        </AnimatePresence>
      </div>

      {/* Snooze */}
      {canSnooze && (
        <div className="relative" ref={snoozeMenuRef}>
          <ActionTooltip label={t("snooze")}>
            <button
              type="button"
              aria-label={t("snooze")}
              disabled={isBusy}
              onClick={() => setSnoozeMenuOpen((prev) => !prev)}
              className={cn(
                "rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-accent active:bg-accent/70 hover:text-foreground",
                "disabled:pointer-events-none disabled:opacity-50",
                snoozeMenuOpen && "bg-accent text-foreground",
              )}
            >
              <AlarmClock className="size-4" />
            </button>
          </ActionTooltip>
          {snoozeMenuOpen && (
            <div className="absolute left-0 top-full z-50 mt-1 min-w-[220px] rounded-md border border-border bg-popover shadow-md">
              <SnoozePicker
                onPick={(at) => {
                  setSnoozeMenuOpen(false);
                  handleSnooze(at);
                }}
              />
            </div>
          )}
        </div>
      )}

      {/* Unsnooze */}
      {canUnsnooze && (
        <ActionTooltip label={t("unsnoozeTooltip")}>
          <button
            type="button"
            aria-label={t("unsnooze")}
            disabled={isBusy}
            onClick={handleUnsnooze}
            className={cn(
              "rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-accent active:bg-accent/70 hover:text-foreground",
              "disabled:pointer-events-none disabled:opacity-50",
            )}
          >
            <AlarmClockOff className="size-4" />
          </button>
        </ActionTooltip>
      )}

      {/* Tag */}
      <div className="relative" ref={tagMenuRef}>
        <ActionTooltip label={t("addTag")}>
        <button
          type="button"
          aria-label={t("addTag")}
          disabled={isBusy}
          onClick={() => setTagMenuOpen((prev) => !prev)}
          className={cn(
            "rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-accent active:bg-accent/70 hover:text-foreground",
            "disabled:pointer-events-none disabled:opacity-50",
            tagMenuOpen && "bg-accent text-foreground",
          )}
        >
          <Tag className="size-4" />
        </button>
        </ActionTooltip>

        <AnimatePresence>
          {tagMenuOpen && (
          <AnimatedDiv
            variants={menuVariants}
            initial="initial"
            animate="animate"
            exit="exit"
            className="absolute left-0 top-full z-50 mt-1 min-w-[160px] rounded-md border border-border bg-popover py-1 shadow-md"
          >
            {allTags.map((tag) => (
              <button
                key={tag.id}
                type="button"
                data-menu-item
                onClick={() => handleBulkTag(tag.id)}
                className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm transition-colors hover:bg-accent active:bg-accent/70"
              >
                <span
                  className="size-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: tag.color }}
                />
                {tag.name}
              </button>
            ))}
            {allTags.length === 0 && (
              <span className="block px-3 py-1.5 text-sm text-muted-foreground">
                {t("noTags")}
              </span>
            )}
          </AnimatedDiv>
          )}
        </AnimatePresence>
      </div>

      {/* Spacer */}
      <div className="flex-1" />

      {/* Clear selection */}
      <ActionTooltip label={t("clearSelection")}>
        <button
          type="button"
          aria-label={t("clearSelection")}
          onClick={clearBulkSelection}
          className="rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-accent active:bg-accent/70 hover:text-foreground"
        >
          <X className="size-4" />
        </button>
      </ActionTooltip>
    </>
  );

  return (
    <AnimatePresence>
      {hasSelection ? (
        <ActionTooltipProvider>
          <AnimatedDiv
            key="bulk-action-bar"
            data-testid="bulk-action-bar-transition"
            variants={barMotionProps}
            initial="initial"
            animate="animate"
            exit="exit"
            className="flex shrink-0 items-center gap-1 border-b border-border bg-muted/50 px-3 py-1.5"
          >
            {actionContent}
          </AnimatedDiv>
        </ActionTooltipProvider>
      ) : null}
    </AnimatePresence>
  );
}
