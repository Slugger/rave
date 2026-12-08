"use client";

import { useState, type FormEvent } from "react";
import { BookUser, CalendarDays, Loader2, RefreshCw, Trash2, AlertTriangle, ListTodo } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { EVENT_COLORS, getEventColorClasses } from "@/components/calendar/calendarUtils";
import {
  CALDAV_REFRESH_CHOICES,
  useCalDavCalendarsSwitch,
  useCalDavBook,
  useCalDavContacts,
  useCalDavTaskList,
  useCalDavTasks,
  useRefreshCalDav,
  useRemoveCalDav,
  useUpdateCalDav,
  useUpdateCalDavCalendar,
  type CalDavAccount,
} from "@/hooks/useCalDavAccounts";
import { ApiRequestError, errorMessage } from "@/lib/apiErrors";
import { useTranslations } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { formatAgo } from "../format";
import { subscriptionWarnings } from "./CalendarSubscriptions";
import { CardShell, ServiceChip } from "./CardShell";
import { DetachChoice } from "@/components/tasks/DetachChoice";

type T = ReturnType<typeof useTranslations<"calendar.caldav">>;

const selectClass =
  "h-8 rounded-md border border-input bg-background px-2 text-sm text-foreground outline-none focus:border-ring focus:ring-[3px] focus:ring-ring/50 dark:bg-input/30";

/** Fetch error codes (backend `calendar::http::codes`) → key in `calendar.caldav.errors`. */
const ERROR_KEYS: Record<string, string> = {
  auth: "auth",
  no_caldav: "noCaldav",
  cross_origin: "crossOrigin",
  bad_response: "badResponse",
  bad_url: "badUrl",
  refused: "refused",
  http_not_allowed: "httpNotAllowed",
  not_found: "notFound",
  denied: "denied",
  rate_limited: "rateLimited",
  http_status: "httpStatus",
  too_large: "tooLarge",
  timeout: "timeout",
  connect: "connect",
  redirects: "redirects",
  not_calendar: "notCalendar",
  too_many_events: "tooManyEvents",
  no_carddav: "noCarddav",
  no_tasks: "noTasks",
  too_many_lists: "tooManyLists",
};

/** A CalDAV error code in words. */
export function caldavError(t: T, code: string | null, detail: string | null): string {
  if (code === "connect" && detail === "certificate") return t("errors.certificate");
  const key = (code && ERROR_KEYS[code]) || "unknown";
  return t(`errors.${key}` as "errors.unknown", { detail: detail ?? "" });
}

/** The status line: synced when, syncing, a refused password, or what went wrong. */
export function caldavStatus(t: T, a: CalDavAccount): string {
  if (a.refreshing) return t("refreshing");
  if (a.status === "needs_auth") return t("needsAuth");
  if (a.status === "pending") return t("pending");
  if (a.status === "error") {
    const reason = t("notSynced", { reason: caldavError(t, a.error, a.error_detail) });
    return a.last_ok_at ? `${reason}; ${t("lastGood", { time: formatAgo(a.last_ok_at) })}` : reason;
  }
  return a.last_ok_at ? t("synced", { time: formatAgo(a.last_ok_at) }) : t("pending");
}

/** How the address books last synced, in words (null: nothing to say). */
export function contactsStatus(t: T, a: CalDavAccount): string | null {
  const c = a.contacts;
  if (!c?.enabled) return null;
  if (c.status === "pending") return t("pending");
  if (c.status === "error") {
    const reason = t("contacts.notSynced", { reason: caldavError(t, c.error, c.error_detail) });
    return c.last_ok_at ? `${reason}; ${t("lastGood", { time: formatAgo(c.last_ok_at) })}` : reason;
  }
  return c.last_ok_at ? t("synced", { time: formatAgo(c.last_ok_at) }) : t("pending");
}

/** The account's address books: the switch, how they synced, each book with its contacts. */
function ContactsSection({ account }: { account: CalDavAccount }) {
  const t = useTranslations("calendar.caldav");
  const toggle = useCalDavContacts();
  const book = useCalDavBook();
  const c = account.contacts;
  const on = !!c?.enabled;
  const status = contactsStatus(t, account);
  const flip = (enabled: boolean) =>
    toggle.mutate(
      { id: account.id, enabled },
      {
        onSuccess: (a) =>
          toast.success(enabled ? t("contacts.turnedOn", { count: a.contacts?.books.length ?? 0 }) : t("contacts.turnedOff")),
        onError: (err) => {
          if (err instanceof ApiRequestError && err.code === "CARDDAV_DISCOVERY") {
            toast.error(t("contacts.notFound", { reason: caldavError(t, err.detail ?? null, null) }));
          } else if (err instanceof ApiRequestError && err.code === "CALDAV_NEEDS_AUTH") {
            toast.error(t("needsAuth"));
          } else if (err instanceof ApiRequestError && err.code === "CALDAV_LAST_SERVICE") {
            toast.error(t("lastService"));
          } else {
            toast.error(errorMessage(err));
          }
        },
      },
    );
  return (
    <div className="space-y-2" data-testid="carddav-section">
      <label className="flex cursor-pointer items-start gap-3 text-sm">
        <input
          type="checkbox"
          className="mt-0.5"
          checked={on}
          disabled={toggle.isPending || (on && !account.calendars_enabled && !account.tasks?.enabled)}
          title={on && !account.calendars_enabled && !account.tasks?.enabled ? t("lastService") : undefined}
          onChange={(e) => flip(e.target.checked)}
        />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5 font-medium">
            {t("contacts.toggle")}
            {toggle.isPending && <Loader2 className="size-3.5 animate-spin" />}
          </span>
          <span className="block text-xs text-muted-foreground">{on ? t("contacts.hintOn") : t("contacts.hint")}</span>
        </span>
      </label>
      {status && (
        <p className={cn("text-xs", c?.status === "error" ? "text-destructive" : "text-muted-foreground")} role="status" data-testid="carddav-status">
          {status}
        </p>
      )}
      {on && c.books.length > 0 && (
        <ul className="divide-y divide-border rounded-md border border-border bg-background" data-testid="carddav-books">
          {c.books.map((b) => (
            <li key={b.id} className="flex flex-wrap items-center gap-3 px-3 py-2 text-sm">
              <label className={cn("flex min-w-0 flex-1 cursor-pointer items-center gap-2", !b.enabled && "text-muted-foreground")}>
                <input
                  type="checkbox"
                  checked={b.enabled}
                  disabled={book.isPending}
                  aria-label={t("contacts.syncBook", { name: b.name })}
                  onChange={(e) =>
                    book.mutate(
                      { id: account.id, book: b.id, enabled: e.target.checked },
                      { onError: (err) => toast.error(errorMessage(err)) },
                    )
                  }
                />
                <BookUser className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                <span className="min-w-0 flex-1 truncate">{b.name}</span>
              </label>
              {!b.can_write && (
                <span className="text-[11px] text-muted-foreground" title={t("contacts.readOnly")}>
                  {t("readOnlyCalendar")}
                </span>
              )}
              {b.enabled && <span className="text-[11px] text-muted-foreground">{t("contacts.count", { count: b.contacts })}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** How the task lists last synced, in words (null: nothing to say). */
export function tasksStatus(t: T, a: CalDavAccount): string | null {
  const c = a.tasks;
  if (!c?.enabled) return null;
  if (c.status === "pending") return t("pending");
  if (c.status === "error") {
    const reason = t("tasks.notSynced", { reason: caldavError(t, c.error, c.error_detail ?? null) });
    return c.last_ok_at ? `${reason}; ${t("lastGood", { time: formatAgo(c.last_ok_at) })}` : reason;
  }
  return c.last_ok_at ? t("synced", { time: formatAgo(c.last_ok_at) }) : t("pending");
}

/**
 * The account's task lists (VTODO collections): the Sync tasks switch, how
 * they synced, each list with its own switch. Switching off asks whether the
 * tasks stay in Rave (the default) or leave it.
 */
export function TasksSection({ account }: { account: CalDavAccount }) {
  const t = useTranslations("calendar.caldav");
  const toggle = useCalDavTasks();
  const list = useCalDavTaskList();
  const c = account.tasks;
  const on = !!c?.enabled;
  const last = on && !account.calendars_enabled && !account.contacts?.enabled;
  const status = tasksStatus(t, account);
  // What is waiting for the keep/remove choice: the whole switch, or one list.
  const [asking, setAsking] = useState<{ list: number | null; name: string } | null>(null);
  const onError = (err: unknown) => {
    if (err instanceof ApiRequestError && err.code === "TASKS_DISCOVERY") {
      toast.error(t("tasks.notFound", { reason: caldavError(t, err.detail ?? null, null) }));
    } else if (err instanceof ApiRequestError && err.code === "CALDAV_NEEDS_AUTH") {
      toast.error(t("needsAuth"));
    } else if (err instanceof ApiRequestError && err.code === "CALDAV_LAST_SERVICE") {
      toast.error(t("lastService"));
    } else {
      toast.error(errorMessage(err));
    }
  };
  const switchOn = () =>
    toggle.mutate(
      { id: account.id, enabled: true },
      { onSuccess: (a) => toast.success(t("tasks.turnedOn", { count: a.tasks?.lists.length ?? 0 })), onError },
    );
  const confirmOff = (keep: boolean) => {
    if (!asking) return;
    const done = { onSettled: () => setAsking(null), onError };
    if (asking.list === null) {
      toggle.mutate({ id: account.id, enabled: false, keep }, { ...done, onSuccess: () => toast.success(t("tasks.turnedOff")) });
    } else {
      list.mutate({ id: account.id, list: asking.list, enabled: false, keep }, done);
    }
  };
  return (
    <div className="space-y-2" data-testid="caldav-tasks-section">
      <label className="flex cursor-pointer items-start gap-3 text-sm">
        <input
          type="checkbox"
          className="mt-0.5"
          checked={on}
          disabled={toggle.isPending || last}
          title={last ? t("lastService") : undefined}
          onChange={(e) => (e.target.checked ? switchOn() : setAsking({ list: null, name: account.name }))}
        />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5 font-medium">
            {t("tasks.toggle")}
            {toggle.isPending && <Loader2 className="size-3.5 animate-spin" />}
          </span>
          <span className="block text-xs text-muted-foreground">{on ? t("tasks.hintOn") : t("tasks.hint")}</span>
        </span>
      </label>
      {asking && (
        <DetachChoice
          message={asking.list === null ? t("tasks.offQuestion", { name: asking.name }) : t("tasks.listOffQuestion", { name: asking.name })}
          confirmLabel={t("tasks.switchOff")}
          pending={toggle.isPending || list.isPending}
          onConfirm={confirmOff}
          onCancel={() => setAsking(null)}
        />
      )}
      {status && (
        <p className={cn("text-xs", c?.status === "error" ? "text-destructive" : "text-muted-foreground")} role="status" data-testid="caldav-tasks-status">
          {status}
        </p>
      )}
      {on && c.lists.length > 0 && (
        <ul className="divide-y divide-border rounded-md border border-border bg-background" data-testid="caldav-task-lists">
          {c.lists.map((l) => (
            <li key={l.id} className="flex flex-wrap items-center gap-3 px-3 py-2 text-sm">
              <label className={cn("flex min-w-0 flex-1 cursor-pointer items-center gap-2", !l.enabled && "text-muted-foreground")}>
                <input
                  type="checkbox"
                  checked={l.enabled}
                  disabled={list.isPending}
                  aria-label={t("tasks.syncList", { name: l.name })}
                  onChange={(e) =>
                    e.target.checked
                      ? list.mutate({ id: account.id, list: l.id, enabled: true }, { onError })
                      : setAsking({ list: l.id, name: l.name })
                  }
                />
                <ListTodo className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                <span className="min-w-0 flex-1 truncate">{l.name}</span>
              </label>
              {l.can_write === false && <span className="text-[11px] text-muted-foreground">{t("readOnlyCalendar")}</span>}
              {l.enabled && <span className="text-[11px] text-muted-foreground">{t("tasks.count", { count: l.tasks })}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** The account's Calendars switch (off: only its address books are used). */
function CalendarsSwitch({ account }: { account: CalDavAccount }) {
  const t = useTranslations("calendar.caldav");
  const toggle = useCalDavCalendarsSwitch();
  const on = account.calendars_enabled;
  const last = on && !account.contacts?.enabled && !account.tasks?.enabled;
  const flip = (enabled: boolean) =>
    toggle.mutate(
      { id: account.id, enabled },
      {
        onSuccess: (a) => toast.success(enabled ? t("added", { count: a.calendars.length }) : t("calendarsOff")),
        onError: (err) => {
          if (err instanceof ApiRequestError && err.code === "CALDAV_DISCOVERY") {
            toast.error(t("calendarsNotFound", { reason: caldavError(t, err.detail ?? null, null) }));
          } else if (err instanceof ApiRequestError && err.code === "CALDAV_LAST_SERVICE") {
            toast.error(t("lastService"));
          } else if (err instanceof ApiRequestError && err.code === "CALDAV_NEEDS_AUTH") {
            toast.error(t("needsAuth"));
          } else {
            toast.error(errorMessage(err));
          }
        },
      },
    );
  return (
    <label className="flex cursor-pointer items-start gap-3 text-sm">
      <input
        type="checkbox"
        className="mt-0.5"
        checked={on}
        disabled={toggle.isPending || last}
        title={last ? t("lastService") : undefined}
        onChange={(e) => flip(e.target.checked)}
      />
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5 font-medium">
          {t("calendarsToggle")}
          {toggle.isPending && <Loader2 className="size-3.5 animate-spin" />}
        </span>
        <span className="block text-xs text-muted-foreground">{on ? t("calendarsHintOn") : t("calendarsHint")}</span>
      </span>
    </label>
  );
}

/** Enter a new app password after the server refused the stored one. */
function PasswordForm({ account }: { account: CalDavAccount }) {
  const t = useTranslations("calendar.caldav");
  const update = useUpdateCalDav();
  const [password, setPassword] = useState("");
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!password) return;
    update.mutate(
      { id: account.id, password },
      { onSuccess: () => setPassword(""), onError: (err) => toast.error(errorMessage(err)) },
    );
  };
  return (
    <form onSubmit={submit} className="flex flex-wrap items-end gap-2 pt-1">
      <div className="min-w-48 flex-1 space-y-1">
        <Label htmlFor={`caldav-password-${account.id}`} className="text-xs">
          {t("newPassword")}
        </Label>
        <Input
          id={`caldav-password-${account.id}`}
          type="password"
          autoComplete="new-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      </div>
      <Button type="submit" size="sm" disabled={!password || update.isPending}>
        {update.isPending && <Loader2 className="size-4 animate-spin" />}
        {t("savePassword")}
      </Button>
    </form>
  );
}

/**
 * A calendar & contacts account (CalDAV/CardDAV: Nextcloud, iCloud, Fastmail,
 * Radicale...) as a card among the connected accounts: its status in words, a
 * password form when the server refuses the stored one, and when open its
 * calendars (show, colour, events), its address books (the Contacts switch)
 * and how often it syncs.
 */
/** The account's name, changed where it is shown (saved on leaving the field or Enter). */
function NameField({ account }: { account: CalDavAccount }) {
  const t = useTranslations("calendar.caldav");
  const update = useUpdateCalDav();
  const [name, setName] = useState(account.name);
  const save = () => {
    const next = name.trim();
    if (!next || next === account.name) {
      setName(account.name);
      return;
    }
    update.mutate(
      { id: account.id, name: next },
      {
        onSuccess: () => toast.success(t("renamed")),
        onError: (err) => {
          setName(account.name);
          toast.error(errorMessage(err));
        },
      },
    );
  };
  return (
    <div className="space-y-1.5">
      <Label htmlFor={`caldav-name-${account.id}`}>{t("name")}</Label>
      <Input
        id={`caldav-name-${account.id}`}
        maxLength={200}
        value={name}
        disabled={update.isPending}
        onChange={(e) => setName(e.target.value)}
        onBlur={save}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            e.currentTarget.blur();
          }
        }}
      />
    </div>
  );
}

export function CalDavAccountCard({ account, open, onToggle }: { account: CalDavAccount; open: boolean; onToggle: () => void }) {
  const t = useTranslations("calendar.caldav");
  const ts = useTranslations("calendar.subscriptions");
  const tcal = useTranslations("calendar");
  const tc = useTranslations("common");
  const refresh = useRefreshCalDav();
  const remove = useRemoveCalDav();
  const update = useUpdateCalDav();
  const updateCalendar = useUpdateCalDavCalendar();
  const [confirming, setConfirming] = useState(false);
  const failing = account.status === "error" || account.status === "needs_auth";
  const warnings = subscriptionWarnings(ts, account.warning);
  const busy = refresh.isPending || account.refreshing;
  // Removing an account with synced tasks asks whether they stay in Rave.
  const hasTasks = !!account.tasks?.enabled && account.tasks.lists.some((l) => l.enabled);

  const syncNow = () =>
    refresh.mutate(account.id, {
      onError: (err) => toast.error(err instanceof ApiRequestError && err.code === "CALDAV_BUSY" ? t("busy") : errorMessage(err)),
    });

  const summary = (
    <>
      <div className="flex flex-wrap items-center gap-1.5">
        {account.calendars_enabled && <ServiceChip tone={failing ? "error" : "ok"}>{t("chip")}</ServiceChip>}
        {account.contacts?.enabled && (
          <ServiceChip tone={failing || account.contacts.status === "error" ? "error" : "ok"}>{t("contacts.chip")}</ServiceChip>
        )}
        {account.tasks?.enabled && (
          <ServiceChip tone={failing || account.tasks.status === "error" ? "error" : "ok"}>{t("tasks.chip")}</ServiceChip>
        )}
      </div>
      <p className={cn("text-xs", failing ? "text-destructive" : "text-muted-foreground")} role="status" data-testid="caldav-status">
        {caldavStatus(t, account)}
      </p>
      {account.status === "needs_auth" && <PasswordForm account={account} />}
      {warnings.map((w) => (
        <p key={w} className="flex items-start gap-1.5 text-xs text-amber-700 dark:text-amber-400">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
          {w}
        </p>
      ))}
    </>
  );

  return (
    <CardShell
      cardKey={`caldav-${account.id}`}
      label={account.name}
      open={open}
      onToggle={onToggle}
      icon={
        <span
          aria-hidden
          data-testid="caldav-icon"
          className="relative flex size-10 shrink-0 items-center justify-center rounded-full border border-border bg-primary/10 text-primary"
        >
          {/* What the account syncs: calendars, an address book, or both (the calendar with a book on it). */}
          {account.calendars_enabled ? <CalendarDays className="size-5" /> : <BookUser className="size-5" />}
          {account.calendars_enabled && account.contacts?.enabled && (
            <span className="absolute -right-1 -bottom-1 flex size-5 items-center justify-center rounded-full border border-border bg-background">
              <BookUser className="size-3" />
            </span>
          )}
        </span>
      }
      title={account.name}
      subtitle={`${account.username} · ${account.host}`}
      summary={summary}
      actions={
        <>
          <Button type="button" size="icon" variant="ghost" aria-label={t("refreshNow")} title={t("refreshNow")} disabled={busy} onClick={syncNow}>
            {busy ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}
          </Button>
          <Button
            type="button"
            size="icon"
            variant="ghost"
            aria-label={t("removeTitle", { name: account.name })}
            title={tc("remove")}
            onClick={() => setConfirming((c) => !c)}
          >
            <Trash2 className="size-4" />
          </Button>
        </>
      }
      panel={
        confirming &&
        (hasTasks ? (
          <div className="border-t border-border p-4">
            <DetachChoice
              message={t("confirmRemove", { name: account.name })}
              confirmLabel={tc("remove")}
              destructive
              pending={remove.isPending}
              onCancel={() => setConfirming(false)}
              onConfirm={(keepTasks) =>
                remove.mutate(
                  { id: account.id, keepTasks },
                  {
                    onSuccess: () => toast.success(t("removed")),
                    onError: (err) => toast.error(errorMessage(err)),
                    onSettled: () => setConfirming(false),
                  },
                )
              }
            />
          </div>
        ) : (
          <div role="alertdialog" aria-label={tc("remove")} className="flex flex-wrap items-center gap-2 border-t border-border bg-muted/60 p-4 text-sm">
            <p className="min-w-48 flex-1">{t("confirmRemove", { name: account.name })}</p>
            <Button variant="outline" size="sm" onClick={() => setConfirming(false)}>
              {tc("cancel")}
            </Button>
            <Button
              variant="destructive"
              size="sm"
              disabled={remove.isPending}
              onClick={() =>
                remove.mutate(account.id, {
                  onSuccess: () => toast.success(t("removed")),
                  onError: (err) => toast.error(errorMessage(err)),
                  onSettled: () => setConfirming(false),
                })
              }
            >
              {tc("remove")}
            </Button>
          </div>
        ))
      }
    >
      <div className="space-y-3 border-t border-border p-4">
        <NameField key={account.name} account={account} />
        <div className="text-sm font-medium">{t("calendars")}</div>
        <CalendarsSwitch account={account} />
        {!account.calendars_enabled ? null : account.calendars.length === 0 ? (
          <p className="text-xs text-muted-foreground">{t("noCalendars")}</p>
        ) : (
          <ul className="divide-y divide-border rounded-md border border-border bg-background" data-testid="caldav-calendars">
            {account.calendars.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center gap-3 px-3 py-2 text-sm">
                <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-3">
                  <input
                    type="checkbox"
                    checked={c.visible}
                    aria-label={t("showCalendar", { name: c.name })}
                    disabled={updateCalendar.isPending}
                    onChange={(e) => updateCalendar.mutate({ account: account.id, calendar: c.id, visible: e.target.checked })}
                  />
                  <span className={cn("size-3 shrink-0 rounded-full", getEventColorClasses(c.color).dot)} aria-hidden />
                  <span className="min-w-0 flex-1 truncate">{c.name}</span>
                </label>
                {!c.can_write && <span className="text-[11px] text-muted-foreground" title={t("readOnly")}>{t("readOnlyCalendar")}</span>}
                <span className="text-[11px] text-muted-foreground">{t("events", { count: c.events })}</span>
                <select
                  aria-label={t("colorOf", { name: c.name })}
                  className={selectClass}
                  value={c.color}
                  onChange={(e) => updateCalendar.mutate({ account: account.id, calendar: c.id, color: e.target.value })}
                >
                  {EVENT_COLORS.map((col) => (
                    <option key={col.value} value={col.value}>
                      {tcal(`colors.${col.value}`)}
                    </option>
                  ))}
                </select>
              </li>
            ))}
          </ul>
        )}
        <div className="text-sm font-medium">{t("contacts.title")}</div>
        <ContactsSection account={account} />
        <div className="text-sm font-medium">{t("tasks.title")}</div>
        <TasksSection account={account} />
        <div className="flex flex-wrap items-center gap-2">
          <Label htmlFor={`caldav-refresh-${account.id}`} className="text-xs">
            {t("refresh")}
          </Label>
          <select
            id={`caldav-refresh-${account.id}`}
            className={selectClass}
            value={account.refresh_minutes}
            onChange={(e) => update.mutate({ id: account.id, refresh_minutes: Number(e.target.value) }, { onError: (err) => toast.error(errorMessage(err)) })}
          >
            {CALDAV_REFRESH_CHOICES.map((m) => (
              <option key={m} value={m}>
                {t("refreshEvery", { minutes: String(m) })}
              </option>
            ))}
          </select>
        </div>
      </div>
    </CardShell>
  );
}
