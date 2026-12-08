"use client";

import { useState, useCallback, useMemo, useRef, useEffect } from "react";
import {
  Search,
  UserPlus,
  Users,
  Loader2,
  FolderPlus,
  Upload,
  Download,
  Pencil,
  Trash2,
  ChevronLeft,
  Star,
} from "lucide-react";
import { useIsMobile } from "@/hooks/useIsMobile";
import { useVirtualizer } from "@tanstack/react-virtual";
import { INDEX_LETTERS, displayName, filterContacts, indexContacts, secondLine, useAllContacts } from "@/hooks/useAllContacts";
import { LetterBubble, LetterRail } from "@/components/contacts/LetterRail";
import { ContactMasonry } from "@/components/contacts/ContactMasonry";
import { DemoLocked, LOCKED_CLASS } from "@/components/shared/DemoLocked";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/Chip";
import { apiDownload } from "@/lib/api";
import {
  useCreateContact,
  useDeleteContact,
  useImportContacts,
} from "@/hooks/useContacts";
import {
  useContactGroups,
  useCreateGroup,
  useDeleteGroup,
  useUpdateGroup,
  useGroupMembers,
} from "@/hooks/useContactGroups";
import { ContactCard, InitialsAvatar, photoOf } from "@/components/contacts/ContactCard";
import { ContactDialog } from "@/components/contacts/ContactDialog";
import { GroupDialog } from "@/components/contacts/GroupDialog";
import { useUiStore } from "@/stores/useUiStore";
import { createFadeSlideVariants } from "@/lib/motion/variants";
import { AnimatedDiv } from "@/lib/motion/AnimatedDiv";
import type { Contact } from "@/types/contact";
import { useTranslations } from "@/lib/i18n";
import { useServerCapability } from "@/hooks/usePgp";

export function ContactsPanel() {
  const t = useTranslations("contacts");
  const tc = useTranslations("common");
  const [search, setSearch] = useState("");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [groupDialogOpen, setGroupDialogOpen] = useState(false);
  const [editingGroup, setEditingGroup] = useState<{
    id: string;
    name: string;
  } | null>(null);
  const [selectedContact, setSelectedContact] = useState<Contact | null>(null);
  const [activeGroupId, setActiveGroupId] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const effectiveAnimationMode = useUiStore((s) => s.effectiveAnimationMode);
  const panelTransition = useMemo(() => createFadeSlideVariants(effectiveAnimationMode, "x"), [effectiveAnimationMode]);
  const isMobile = useIsMobile();

  const { data: everyone, isLoading, error } = useAllContacts();
  const createContact = useCreateContact();
  const deleteContact = useDeleteContact();
  const importContacts = useImportContacts();

  const { data: groupsData } = useContactGroups();
  const groups = useMemo(() => groupsData?.groups ?? [], [groupsData]);
  const createGroup = useCreateGroup();
  const updateGroup = useUpdateGroup();
  const deleteGroup = useDeleteGroup();
  const { data: groupMembersData } = useGroupMembers(activeGroupId);

  // Sorted and indexed once per load; the search and the group only filter.
  const indexed = useMemo(() => indexContacts(everyone ?? []), [everyone]);
  const totalCount = indexed.length;
  const byId = useMemo(() => new Map(indexed.map((r) => [r.contact.id, r.contact])), [indexed]);
  const rows = useMemo(() => {
    const found = filterContacts(indexed, search);
    // When a group is selected, only its members.
    if (activeGroupId && groupMembersData) {
      const memberIds = new Set(groupMembersData.members.map((m) => m.id));
      return found.filter((r) => memberIds.has(r.contact.id));
    }
    return found;
  }, [indexed, search, activeGroupId, groupMembersData]);
  const contacts = useMemo(() => rows.map((r) => r.contact), [rows]);
  const letterOf = useMemo(() => rows.map((r) => r.letter), [rows]);

  // The selected contact from the live data, so edits show without selecting
  // it again; gone once it is deleted (here or in its address book). It stays
  // selected while a search or group hides it.
  const liveSelectedContact = useMemo(
    () => (selectedContact ? (byId.get(selectedContact.id) ?? (everyone ? null : selectedContact)) : null),
    [byId, everyone, selectedContact],
  );

  // The list: virtual rows, an index letter per row, the A–Ö rail.
  const listRef = useRef<HTMLDivElement>(null);
  const presentLetters = useMemo(() => new Set(letterOf), [letterOf]);
  const firstIndexOf = useMemo(() => {
    const m = new Map<string, number>();
    letterOf.forEach((l, i) => { if (!m.has(l)) m.set(l, i); });
    return m;
  }, [letterOf]);
  // eslint-disable-next-line react-hooks/incompatible-library -- useVirtualizer is designed for this usage
  const virtualizer = useVirtualizer({
    count: contacts.length,
    getScrollElement: () => listRef.current,
    estimateSize: () => 56,
    overscan: 8,
  });
  // A new search or group starts at the top of its list.
  useEffect(() => {
    listRef.current?.scrollTo?.({ top: 0 });
  }, [search, activeGroupId]);
  const [bubble, setBubble] = useState<string | null>(null);
  const bubbleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flash = useCallback((l: string) => {
    setBubble(l);
    if (bubbleTimer.current) clearTimeout(bubbleTimer.current);
    bubbleTimer.current = setTimeout(() => setBubble(null), 700);
  }, []);
  const jumpTo = useCallback(
    (l: string) => {
      const i = firstIndexOf.get(l);
      if (i === undefined) return;
      virtualizer.scrollToIndex(i, { align: "start" });
      flash(l);
    },
    [firstIndexOf, virtualizer, flash],
  );
  // The letter at the top while scrolling fast.
  const lastScroll = useRef({ top: 0, t: 0 });
  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const onScroll = () => {
      const now = performance.now();
      const speed = Math.abs(el.scrollTop - lastScroll.current.top) / Math.max(1, now - lastScroll.current.t);
      lastScroll.current = { top: el.scrollTop, t: now };
      if (speed > 2) {
        const first = virtualizer.getVirtualItems().find((v) => v.end > el.scrollTop);
        if (first) flash(letterOf[first.index]);
      }
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => el.removeEventListener("scroll", onScroll);
  }, [virtualizer, letterOf, flash]);
  // The cards on the right start at the list's first row in view.
  const topIndex = virtualizer.range?.startIndex ?? 0;
  const topLetter = letterOf[topIndex] ?? null;

  const handleCreate = useCallback(
    (formData: {
      name: string;
      email: string;
      company?: string;
      notes?: string;
    }) => {
      createContact.mutate(
        { ...formData },
        {
          onSuccess: () => {
            setDialogOpen(false);
          },
        },
      );
    },
    [createContact],
  );

  const handleDelete = useCallback(
    (id: string) => {
      deleteContact.mutate(id, {
        onSuccess: () => setSelectedContact((s) => (s?.id === id ? null : s)),
      });
    },
    [deleteContact],
  );

  const handleCreateGroup = useCallback(
    (name: string) => {
      createGroup.mutate(name, {
        onSuccess: () => setGroupDialogOpen(false),
      });
    },
    [createGroup],
  );

  const handleUpdateGroup = useCallback(
    (name: string) => {
      if (!editingGroup) return;
      updateGroup.mutate(
        { id: editingGroup.id, name },
        {
          onSuccess: () => setEditingGroup(null),
        },
      );
    },
    [updateGroup, editingGroup],
  );

  // The public demo refuses imports: the button is shown disabled with why.
  const demo = useServerCapability("demo", false);
  const handleImport = useCallback(() => {
    fileInputRef.current?.click();
  }, []);

  const handleFileChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (file) {
        importContacts.mutate(file);
        e.target.value = "";
      }
    },
    [importContacts],
  );

  const handleExport = useCallback(() => {
    apiDownload("/contacts/export", "contacts.vcf").catch(() => {});
  }, []);

  const showList = !isMobile || !liveSelectedContact;
  const showDetail = !isMobile || !!liveSelectedContact;

  return (
    <AnimatedDiv
      data-testid="contacts-panel-transition"
      variants={panelTransition}
      initial={panelTransition.initial}
      animate={panelTransition.animate}
      exit={panelTransition.exit}
      className="flex h-full min-w-0 flex-1"
    >
      {/* Contact list */}
      {showList && <div className="flex w-full shrink-0 flex-col border-r border-border md:w-[360px] md:shrink-0">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <div className="flex items-center gap-2">
            <Users className="size-5 text-primary" />
            <h1 className="text-base font-semibold text-foreground">{t("title")}</h1>
          </div>
          <div className="flex items-center gap-1">
            {demo ? (
              <DemoLocked reason="lockedUploads" note="popover" align="start">
                {(locked) => (
                  <Button variant="ghost" size="icon-sm" aria-label={t("importVcf")} className={LOCKED_CLASS} {...locked}>
                    <Upload className="size-4" />
                  </Button>
                )}
              </DemoLocked>
            ) : (
              <Button
                variant="ghost"
                size="icon-sm"
                onClick={handleImport}
                title={t("importVcf")}
                aria-label={t("importVcf")}
                disabled={importContacts.isPending}
              >
                <Upload className="size-4" />
              </Button>
            )}
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={handleExport}
              title={t("exportVcf")}
              aria-label={t("exportVcf")}
            >
              <Download className="size-4" />
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={() => setGroupDialogOpen(true)}
              title={t("newGroup")}
              aria-label={t("newGroup")}
            >
              <FolderPlus className="size-4" />
            </Button>
            <Button
              size="sm"
              onClick={() => setDialogOpen(true)}
              className="gap-1.5"
              title={t("newContact")}
            >
              <UserPlus className="size-4" />
              {t("new")}
            </Button>
          </div>
        </div>

        {/* Hidden file input for import */}
        <input
          ref={fileInputRef}
          type="file"
          accept=".vcf,.vcard,text/vcard"
          className="hidden"
          onChange={handleFileChange}
        />

        {/* Import status */}
        {importContacts.isSuccess && (
          <div className="border-b border-border bg-emerald-500/10 px-4 py-2 text-xs text-emerald-600 dark:text-emerald-400">
            {t("imported", {
              created: importContacts.data.created,
              updated: importContacts.data.updated,
              skipped: importContacts.data.skipped,
            })}
          </div>
        )}

        {/* Group filter tabs */}
        {groups.length > 0 && (
          <div className="flex flex-wrap gap-1 border-b border-border px-3 py-2">
            <Chip
              variant="muted"
              onClick={() => setActiveGroupId(null)}
              active={activeGroupId === null}
            >
              {totalCount > 0
                ? t.rich("allCount", { count: totalCount, dim: (c) => <span className="opacity-60">{c}</span> })
                : tc("all")}
            </Chip>
            {groups.map((g) => (
              <div key={g.id} className="group relative flex items-center">
                <Chip
                  variant="muted"
                  onClick={() => setActiveGroupId(activeGroupId === g.id ? null : g.id)}
                  active={activeGroupId === g.id}
                >
                  <span className="max-w-[120px] truncate">{g.name}</span>
                  <span className="opacity-60 shrink-0">({g.member_count})</span>
                </Chip>
                <div className="ml-0.5 hidden items-center gap-0.5 group-hover:flex">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setEditingGroup({ id: g.id, name: g.name });
                    }}
                    className="rounded p-0.5 text-muted-foreground hover:text-foreground"
                    title={t("renameGroup")}
                    aria-label={t("renameGroup")}
                  >
                    <Pencil className="size-3" />
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      if (activeGroupId === g.id) setActiveGroupId(null);
                      deleteGroup.mutate(g.id);
                    }}
                    className="rounded p-0.5 text-muted-foreground hover:text-destructive"
                    title={t("deleteGroup")}
                    aria-label={t("deleteGroup")}
                  >
                    <Trash2 className="size-3" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Search */}
        <div className="border-b border-border px-3 py-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <input
              type="text"
              placeholder={t("searchPlaceholder")}
              aria-label={t("searchPlaceholder")}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="h-8 w-full rounded-md border border-input bg-transparent pl-8 pr-3 text-sm placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px] outline-none dark:bg-input/30"
            />
          </div>
        </div>

        {/* Contact list */}
        <div className="relative min-h-0 flex-1">
        {contacts.length > 0 && <LetterRail letters={INDEX_LETTERS} present={presentLetters} onLetter={jumpTo} />}
        <LetterBubble letter={bubble} />
        {topLetter && contacts.length > 0 && (
          <div aria-hidden="true" className="pointer-events-none absolute left-0 right-5 top-0 z-10 bg-muted/90 px-4 py-1 text-xs font-semibold text-muted-foreground backdrop-blur-sm">
            {topLetter}
          </div>
        )}
        <div ref={listRef} data-testid="contacts-list" className="h-full overflow-y-auto">
          {isLoading && (
            <div className="flex items-center justify-center py-12">
              <Loader2 className="size-5 animate-spin text-muted-foreground" />
            </div>
          )}

          {error && (
            <div className="px-4 py-8 text-center text-sm text-destructive">
              {t("loadFailed")}
            </div>
          )}

          {!isLoading && !error && contacts.length === 0 && (
            <div className="flex flex-col items-center justify-center gap-2 px-4 py-12">
              <Users className="size-10 text-muted-foreground/40" />
              <p className="text-sm text-muted-foreground">
                {search
                  ? t("noResults")
                  : activeGroupId
                    ? t("emptyGroup")
                    : t("empty")}
              </p>
              {!search && !activeGroupId && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setDialogOpen(true)}
                  className="mt-2 gap-1.5"
                >
                  <UserPlus className="size-4" />
                  {t("addFirst")}
                </Button>
              )}
            </div>
          )}

          <div style={{ height: virtualizer.getTotalSize(), position: "relative" }}>
            {virtualizer.getVirtualItems().map((item) => {
              const contact = contacts[item.index];
              const first = item.index === 0 || letterOf[item.index] !== letterOf[item.index - 1];
              return (
                <div
                  key={contact.id}
                  data-index={item.index}
                  ref={virtualizer.measureElement}
                  style={{ position: "absolute", top: 0, left: 0, width: "100%", transform: `translateY(${item.start}px)` }}
                >
                  {first && (
                    <div className="bg-muted/50 px-4 py-1 text-xs font-semibold text-muted-foreground">
                      {letterOf[item.index]}
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => setSelectedContact(contact)}
                    className={`flex w-full items-center gap-3 py-2.5 pl-4 pr-7 text-left transition-colors hover:bg-accent ${
                      liveSelectedContact?.id === contact.id ? "bg-primary/15 shadow-[inset_3px_0_0_var(--primary)]" : ""
                    }`}
                  >
                    <InitialsAvatar name={displayName(contact)} email={contact.email} size="sm" photo={photoOf(contact)} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-sm font-medium text-foreground">{displayName(contact)}</span>
                        {contact.is_favorite && <Star className="size-3 shrink-0 fill-amber-400 text-amber-400" />}
                      </div>
                      {secondLine(contact) && <div className="truncate text-xs text-muted-foreground">{secondLine(contact)}</div>}
                    </div>
                  </button>
                </div>
              );
            })}
          </div>
        </div>
        </div>
      </div>}

      {/* Detail pane */}
      {showDetail && <div className="flex min-w-0 flex-1 flex-col">
        {/* Mobile back button */}
        {isMobile && liveSelectedContact && (
          <div className="flex shrink-0 items-center gap-2 border-b border-border px-2 py-2">
            <button
              type="button"
              aria-label={t("backToContacts")}
              onClick={() => setSelectedContact(null)}
              className="flex size-8 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              <ChevronLeft className="size-5" />
            </button>
            <span className="truncate text-sm font-semibold">{displayName(liveSelectedContact)}</span>
          </div>
        )}
        {!isMobile ? (
          <div className="min-h-0 flex-1">
            <ContactMasonry
              contacts={contacts}
              start={topIndex}
              selectedId={liveSelectedContact?.id ?? null}
              onSelect={(c) => {
                setSelectedContact(c);
                const i = contacts.findIndex((x) => x.id === c.id);
                if (i >= 0) virtualizer.scrollToIndex(i, { align: "auto" });
              }}
              onDelete={handleDelete}
              isDeleting={deleteContact.isPending}
              groups={groups}
              animationMode={effectiveAnimationMode}
            />
          </div>
        ) : (
        <div className="flex min-w-0 flex-1 items-center justify-center overflow-y-auto">
          {/* On a phone the detail is shown only with a contact selected. */}
          {liveSelectedContact && (
            <AnimatedDiv
              key={`contact-detail-${liveSelectedContact.id}`}
              data-testid="contacts-detail-transition"
              variants={panelTransition}
              initial={panelTransition.initial}
              animate={panelTransition.animate}
              exit={panelTransition.exit}
              className="w-full max-w-lg p-6"
            >
              <ContactCard
                contact={liveSelectedContact}
                onDelete={handleDelete}
                isDeleting={deleteContact.isPending}
                groups={groups}
              />
            </AnimatedDiv>
          )}
        </div>
        )}
      </div>}

      {/* Create contact dialog */}
      <ContactDialog
        open={dialogOpen}
        onClose={() => setDialogOpen(false)}
        onSubmit={handleCreate}
        isPending={createContact.isPending}
      />

      {/* Create group dialog */}
      <GroupDialog
        open={groupDialogOpen}
        onClose={() => setGroupDialogOpen(false)}
        onSubmit={handleCreateGroup}
        isPending={createGroup.isPending}
        title={t("newGroup")}
      />

      {/* Rename group dialog */}
      <GroupDialog
        open={editingGroup !== null}
        onClose={() => setEditingGroup(null)}
        onSubmit={handleUpdateGroup}
        isPending={updateGroup.isPending}
        initialName={editingGroup?.name ?? ""}
        title={t("renameGroup")}
      />
    </AnimatedDiv>
  );
}
