"use client";

import { useState, useRef, useCallback, useMemo } from "react";
import { AnimatePresence } from "framer-motion";
import { Tag, Check } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { ActionTooltip } from "./ActionTooltip";
import { useTranslations } from "@/lib/i18n";
import { useClickOutside } from "@/hooks/useClickOutside";
import { useMenuKeyboard } from "@/hooks/useMenuKeyboard";
import { useUiStore } from "@/stores/useUiStore";
import { AnimatedDiv } from "@/lib/motion/AnimatedDiv";
import { createFadeSlideVariants } from "@/lib/motion/variants";
import {
  useTags,
  useMessageTags,
  useAddTagToMessage,
  useRemoveTagFromMessage,
} from "@/hooks/useTags";

interface TagPickerProps {
  folder: string;
  uid: number;
  /** Controlled open state (the label shortcut opens the reading pane's picker). */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Show "Tags" beside the icon (default), or the icon alone. */
  showLabel?: boolean;
  /** A tooltip on the button (inside an ActionTooltipProvider). */
  tooltip?: string;
  /**
   * No button of its own (it moved into another menu): the list opens from
   * here, to the left, when `open` says so.
   */
  hideButton?: boolean;
}

export function TagPicker({ folder, uid, open, onOpenChange, showLabel = true, tooltip, hideButton = false }: TagPickerProps) {
  const tr = useTranslations("tags");
  const [openState, setOpenState] = useState(false);
  const isOpen = open ?? openState;
  const setIsOpen = useCallback(
    (next: boolean) => (onOpenChange ? onOpenChange(next) : setOpenState(next)),
    [onOpenChange],
  );
  const menuRef = useRef<HTMLDivElement>(null);
  const effectiveAnimationMode = useUiStore((s) => s.effectiveAnimationMode);
  const menuVariants = useMemo(() => createFadeSlideVariants(effectiveAnimationMode, "y"), [effectiveAnimationMode]);

  const { data: tagsData } = useTags();
  const { data: messageTagsData } = useMessageTags(folder, uid);
  const addTag = useAddTagToMessage();
  const removeTag = useRemoveTagFromMessage();

  const allTags = tagsData?.tags ?? [];
  const appliedTagIds = new Set(
    (messageTagsData?.tags ?? []).map((t) => t.id),
  );

  const closeMenu = useCallback(() => setIsOpen(false), [setIsOpen]);
  useClickOutside(menuRef, closeMenu, isOpen);
  useMenuKeyboard(menuRef, isOpen, closeMenu);

  const handleToggle = (tagId: string) => {
    if (appliedTagIds.has(tagId)) {
      removeTag.mutate({ tagId, messageUid: uid, messageFolder: folder });
    } else {
      addTag.mutate({ tagId, messageUid: uid, messageFolder: folder });
    }
  };

  // The same as the other buttons of the reading pane's bar.
  const button = (
    <Button
      aria-label={tr("tags")}
      aria-expanded={isOpen}
      variant="ghost"
      size={showLabel ? "sm" : "icon-sm"}
      onClick={() => setIsOpen(!isOpen)}
      className={cn("shrink-0 gap-1.5", isOpen && "bg-accent text-accent-foreground")}
    >
      <Tag className="size-4" />
      {showLabel && <span>{tr("tags")}</span>}
    </Button>
  );

  return (
    <div className="relative" ref={menuRef}>
      {hideButton ? null : tooltip ? <ActionTooltip label={tooltip}>{button}</ActionTooltip> : button}

      <AnimatePresence>
        {isOpen && (
        <AnimatedDiv
          variants={menuVariants}
          initial="initial"
          animate="animate"
          exit="exit"
          className={cn(
            "absolute top-full z-50 mt-1 min-w-[180px] rounded-md border border-border bg-popover py-1 shadow-md",
            hideButton ? "right-0" : "left-0",
          )}
        >
          {allTags.length === 0 && (
            <span className="block px-3 py-1.5 text-sm text-muted-foreground">
              {tr("noTagsYet")}
            </span>
          )}
          {allTags.map((tag) => {
            const isApplied = appliedTagIds.has(tag.id);
            return (
              <button
                key={tag.id}
                type="button"
                data-menu-item
                onClick={() => handleToggle(tag.id)}
                className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm transition-colors hover:bg-accent active:bg-accent/70"
              >
                <span
                  className="size-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: tag.color }}
                />
                <span className="flex-1 truncate">{tag.name}</span>
                {isApplied && (
                  <Check className="size-3.5 shrink-0 text-primary" />
                )}
              </button>
            );
          })}
        </AnimatedDiv>
        )}
      </AnimatePresence>
    </div>
  );
}
