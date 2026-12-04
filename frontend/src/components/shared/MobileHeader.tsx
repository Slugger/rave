"use client";

import { useState, useRef, useEffect } from "react";
import { ChevronLeft, Menu, Reply, MoreHorizontal, Trash2, Archive, Forward, Type, FileCode, Search, AlarmClock, AlarmClockOff } from "lucide-react";
import { SnoozePicker, useSnoozeWithUndo, useUnsnoozeNow } from "@/components/mail/SnoozeMenu";
import { useSnoozedFolder } from "@/hooks/useSnooze";
import { SearchBar } from "@/components/mail/SearchBar";
import { useUiStore } from "@/stores/useUiStore";
import { toast } from "sonner";
import { useMobileNav } from "@/hooks/useMobileNav";
import { useMessage, useMessages as useFolderMessages, useDeleteMessage, useMoveMessage } from "@/hooks/useMessages";
import { useComposeStore } from "@/stores/useComposeStore";
import { formatFolderName } from "@/components/mail/FolderTree";
import {
  extractHeader,
  buildReplySubject,
  buildReplyQuoteHtml,
  buildReplyQuoteText,
  buildReferences,
  buildForwardSubject,
  buildForwardBody,
  buildForwardBodyHtml,
} from "@/lib/email-utils";
import { cn } from "@/lib/utils";

/** Props for MobileHeader - controls which panel variant is rendered. */
type MobileHeaderProps = {
  panel: "list" | "reading";
};

/** Folder title with message count and a search button that opens the search field in its place. */
function ListHeader() {
  const { goBack } = useMobileNav();
  const activeFolder = useUiStore((s) => s.activeFolder);
  const searchOpen = useUiStore((s) => s.mobileSearchOpen || s.searchActive);
  const setSearchOpen = useUiStore((s) => s.setMobileSearchOpen);
  const clearSearch = useUiStore((s) => s.clearSearch);
  const { data } = useFolderMessages(activeFolder);
  const total = data?.pages[0]?.total_count;

  const buttonClass =
    "flex size-11 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent active:bg-accent/70 hover:text-foreground";

  if (searchOpen) {
    return (
      <div className="md:hidden flex shrink-0 items-center gap-1 border-b border-border bg-background px-1 py-1">
        <button
          type="button"
          aria-label="Close search"
          onClick={() => { clearSearch(); setSearchOpen(false); }}
          className={buttonClass}
        >
          <ChevronLeft className="size-6" />
        </button>
        <SearchBar embedded autoFocus />
      </div>
    );
  }

  return (
    <div className="md:hidden flex shrink-0 items-center gap-2 border-b border-border bg-background px-1 py-1">
      <button type="button" aria-label="Open folders" onClick={goBack} className={buttonClass}>
        <Menu className="size-6" />
      </button>
      <span className="min-w-0 flex-1 truncate text-base font-semibold">
        {formatFolderName(activeFolder)}
        {total !== undefined && (
          <span className="ml-2 text-xs font-normal text-muted-foreground">{total}</span>
        )}
      </span>
      <button type="button" aria-label="Search" onClick={() => setSearchOpen(true)} className={buttonClass}>
        <Search className="size-6" />
      </button>
    </div>
  );
}

function ReadingHeader() {
  const { goBack } = useMobileNav();
  const activeFolder = useUiStore((s) => s.activeFolder);
  const selectedMessageUid = useUiStore((s) => s.selectedMessageUid);
  const selectMessage = useUiStore((s) => s.selectMessage);
  const openReply = useComposeStore((s) => s.openReply);
  const openForward = useComposeStore((s) => s.openForward);
  const bodyMode = useUiStore((s) => s.readingBodyMode);
  const showHeaders = useUiStore((s) => s.readingShowHeaders);
  const toggleBodyMode = useUiStore((s) => s.toggleReadingBodyMode);
  const toggleShowHeaders = useUiStore((s) => s.toggleReadingShowHeaders);

  const { data } = useMessage(activeFolder, selectedMessageUid ?? 0);
  const deleteMessage = useDeleteMessage();
  const moveMessage = useMoveMessage();

  const [menuOpen, setMenuOpenState] = useState(false);
  // The More menu shows the snooze picker in its place.
  const [snoozing, setSnoozing] = useState(false);
  const setMenuOpen = (open: boolean | ((o: boolean) => boolean)) => {
    setMenuOpenState(open);
    setSnoozing(false);
  };
  const menuRef = useRef<HTMLDivElement>(null);
  const snoozedFolder = useSnoozedFolder();
  const snoozeWithUndo = useSnoozeWithUndo();
  const unsnoozeNow = useUnsnoozeNow();

  useEffect(() => {
    if (!menuOpen) return;
    function handleClick(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpenState(false);
        setSnoozing(false);
      }
    }
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, [menuOpen]);

  const handleReply = () => {
    if (!data) return;
    const messageId = extractHeader(data.raw_headers, "Message-ID");
    const refs = extractHeader(data.raw_headers, "References");
    const hasHtml = !!(data.html?.trim());
    openReply({
      to: data.from_address,
      cc: "",
      subject: buildReplySubject(data.subject),
      body: hasHtml ? "<p></p>" : "",
      quotedHtml: hasHtml ? buildReplyQuoteHtml(data.html!, data.from_address, data.date) : null,
      quotedText: buildReplyQuoteText(data.text, data.from_address, data.date),
      inReplyTo: messageId,
      references: buildReferences(refs, messageId),
      isHtml: hasHtml,
    });
  };

  // Like the desktop: to Trash at once, with Undo; in Trash itself, delete for good.
  const handleDelete = () => {
    if (!data) return;
    setMenuOpen(false);
    if (isTrash) {
      deleteMessage.mutate({ folder: activeFolder, uid: data.uid });
      selectMessage(null);
      return;
    }
    const folder = activeFolder;
    const uid = data.uid;
    selectMessage(null);
    moveMessage.mutate(
      { fromFolder: folder, toFolder: "Trash", uid },
      {
        onSuccess: (res) => {
          const newUid = res?.new_uid;
          toast("Moved to trash", {
            duration: 5000,
            action: newUid
              ? {
                  label: "Undo",
                  onClick: () =>
                    moveMessage.mutate(
                      { fromFolder: "Trash", toFolder: folder, uid: newUid },
                      { onError: (e) => toast.error(`Undo failed: ${e.message}`) },
                    ),
                }
              : undefined,
          });
        },
        onError: (e) => toast.error(`Failed: ${e.message}`),
      },
    );
  };

  const handleArchive = () => {
    if (!data) return;
    moveMessage.mutate({ fromFolder: activeFolder, toFolder: "Archive", uid: data.uid });
    selectMessage(null);
    setMenuOpen(false);
  };

  const handleForward = () => {
    if (!data) return;
    const toList = data.to_addresses.map((a) => a.address).join(", ");
    const hasHtml = !!(data.html?.trim());
    openForward?.({
      subject: buildForwardSubject(data.subject),
      body: hasHtml
        ? buildForwardBodyHtml(data.html!, data.from_address, data.date, data.subject, toList)
        : buildForwardBody(data.text, data.from_address, data.date, data.subject, toList),
      isHtml: hasHtml,
    });
    setMenuOpen(false);
  };

  const isTrash = activeFolder === "Trash";

  return (
    <div className="md:hidden flex shrink-0 items-center gap-1 border-b border-border bg-background px-1 py-1">
      <button
        type="button"
        aria-label="Back"
        onClick={goBack}
        className="flex size-11 items-center justify-center rounded-md text-muted-foreground hover:bg-accent active:bg-accent/70 hover:text-foreground"
      >
        <ChevronLeft className="size-6" />
      </button>
      {/* The subject is right below, so the bar names the folder instead */}
      <span className="flex-1 truncate text-sm text-muted-foreground">
        {formatFolderName(activeFolder)}
      </span>
      <button
        type="button"
        aria-label={isTrash ? "Delete permanently" : "Move to Trash"}
        onClick={handleDelete}
        className={cn(
          "flex size-11 items-center justify-center rounded-md text-muted-foreground hover:bg-accent active:bg-accent/70 hover:text-foreground",
          !data && "opacity-40 pointer-events-none",
        )}
      >
        <Trash2 className="size-5" />
      </button>
      <button
        type="button"
        aria-label="Reply"
        onClick={handleReply}
        className={cn(
          "flex size-11 items-center justify-center rounded-md text-muted-foreground hover:bg-accent active:bg-accent/70 hover:text-foreground",
          !data && "opacity-40 pointer-events-none",
        )}
      >
        <Reply className="size-5" />
      </button>

      {/* More actions menu */}
      <div className="relative" ref={menuRef}>
        <button
          type="button"
          aria-label="More actions"
          onClick={() => setMenuOpen((o) => !o)}
          className="flex size-11 items-center justify-center rounded-md text-muted-foreground hover:bg-accent active:bg-accent/70 hover:text-foreground"
        >
          <MoreHorizontal className="size-5" />
        </button>

        {menuOpen && snoozing && (
          <div className="absolute right-0 top-12 z-50 min-w-[230px] rounded-md border border-border bg-popover shadow-md">
            <SnoozePicker
              onPick={(at) => {
                if (!data) return;
                const uid = data.uid;
                setMenuOpen(false);
                selectMessage(null);
                snoozeWithUndo(activeFolder, [uid], at);
              }}
            />
          </div>
        )}
        {menuOpen && !snoozing && (
          <div className="absolute right-0 top-12 z-50 min-w-[160px] rounded-md border border-border bg-popover py-1 shadow-md">
            <button
              type="button"
              onClick={() => setSnoozing(true)}
              disabled={!data || isTrash}
              className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm transition-colors hover:bg-accent active:bg-accent/70 disabled:pointer-events-none disabled:opacity-40"
            >
              <AlarmClock className="size-3.5" />
              Snooze…
            </button>
            {activeFolder === snoozedFolder && (
              <button
                type="button"
                onClick={() => {
                  if (!data) return;
                  unsnoozeNow([data.uid]);
                  selectMessage(null);
                  setMenuOpen(false);
                }}
                disabled={!data}
                className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm transition-colors hover:bg-accent active:bg-accent/70 disabled:pointer-events-none disabled:opacity-40"
              >
                <AlarmClockOff className="size-3.5" />
                Unsnooze
              </button>
            )}
            <button
              type="button"
              onClick={handleArchive}
              disabled={!data || isTrash}
              className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm transition-colors hover:bg-accent active:bg-accent/70 disabled:pointer-events-none disabled:opacity-40"
            >
              <Archive className="size-3.5" />
              Archive
            </button>
            <button
              type="button"
              onClick={handleForward}
              disabled={!data}
              className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm transition-colors hover:bg-accent active:bg-accent/70 disabled:pointer-events-none disabled:opacity-40"
            >
              <Forward className="size-3.5" />
              Forward
            </button>
            <div className="my-1 border-t border-border" />
            <button
              type="button"
              onClick={() => { toggleBodyMode(); setMenuOpen(false); }}
              className={cn(
                "flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm transition-colors hover:bg-accent active:bg-accent/70",
                bodyMode === "plain" && "text-primary",
              )}
            >
              <Type className="size-3.5" />
              {bodyMode === "html" ? "Plain text" : "HTML"}
            </button>
            <button
              type="button"
              onClick={() => { toggleShowHeaders(); setMenuOpen(false); }}
              className={cn(
                "flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm transition-colors hover:bg-accent active:bg-accent/70",
                showHeaders && "text-primary",
              )}
            >
              <FileCode className="size-3.5" />
              Headers
            </button>
            <div className="my-1 border-t border-border" />
            <button
              type="button"
              onClick={handleDelete}
              disabled={!data}
              className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm text-destructive transition-colors hover:bg-accent active:bg-accent/70 disabled:pointer-events-none disabled:opacity-40"
            >
              <Trash2 className="size-3.5" />
              {isTrash ? "Delete permanently" : "Move to Trash"}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

export function MobileHeader({ panel }: MobileHeaderProps) {
  if (panel === "list") return <ListHeader />;
  return <ReadingHeader />;
}
