"use client";

import { useCallback, useState, useRef, useEffect, useMemo } from "react";
import { useMenuKeyboard } from "@/hooks/useMenuKeyboard";
import { AnimatePresence } from "framer-motion";
import { FolderInput } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useFolders } from "@/hooks/useFolders";
import { formatFolderName } from "./FolderTree";
import { useUiStore } from "@/stores/useUiStore";
import { createScaleFadeVariants } from "@/lib/motion/variants";
import { AnimatedDiv } from "@/lib/motion/AnimatedDiv";
import { useTranslations } from "@/lib/i18n";

interface MoveToFolderMenuProps {
  currentFolder: string;
  onMove: (toFolder: string) => void;
  /** Controlled open state (the move shortcut opens the reading pane's menu). */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}

export function MoveToFolderMenu({
  currentFolder,
  onMove,
  open: openProp,
  onOpenChange,
}: MoveToFolderMenuProps) {
  const t = useTranslations("moveTo");
  const [openState, setOpenState] = useState(false);
  const open = openProp ?? openState;
  const setOpen = useCallback(
    (next: boolean) => (onOpenChange ? onOpenChange(next) : setOpenState(next)),
    [onOpenChange],
  );
  const containerRef = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), [setOpen]);
  useMenuKeyboard(containerRef, open, close);
  const { data } = useFolders();
  const effectiveAnimationMode = useUiStore((s) => s.effectiveAnimationMode);
  const menuMotionProps = useMemo(() => createScaleFadeVariants(effectiveAnimationMode), [effectiveAnimationMode]);

  const folders =
    data?.folders.filter((f) => f.name !== currentFolder) ?? [];

  // Close dropdown when clicking outside
  useEffect(() => {
    if (!open) return;
    function handleClick(e: MouseEvent) {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, [open, setOpen]);

  return (
    <div ref={containerRef} className="relative">
      <Button
        variant="ghost"
        size="sm"
        onClick={() => setOpen(!open)}
        className="gap-1.5"
      >
        <FolderInput className="size-4" />
        {t("moveTo")}
      </Button>

      <AnimatePresence>
        {open ? (
          <AnimatedDiv
            key="move-to-folder-menu"
            data-testid="move-to-folder-menu-transition"
            variants={menuMotionProps}
            initial="initial"
            animate="animate"
            exit="exit"
            className="absolute left-0 top-full z-50 mt-1 min-w-[180px] rounded-md border border-border bg-popover py-1 shadow-md"
          >
            {folders.length === 0 ? (
              <div className="px-3 py-2 text-sm text-muted-foreground">
                {t("noOtherFolders")}
              </div>
            ) : (
              folders.map((folder) => (
                <button
                  key={folder.name}
                  type="button"
                  data-menu-item
                  onClick={() => {
                    onMove(folder.name);
                    setOpen(false);
                  }}
                  className="flex w-full items-center px-3 py-1.5 text-left text-sm transition-colors hover:bg-accent active:bg-accent/70"
                >
                  {formatFolderName(folder.name)}
                </button>
              ))
            )}
          </AnimatedDiv>
        ) : null}
      </AnimatePresence>
    </div>
  );
}
