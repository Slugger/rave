"use client";

import { useState, type ComponentType, type ReactNode } from "react";
import { CalendarDays, Contact, Download, KeyRound, Loader2, Mail, RefreshCw, Send, Trash2, UserRound } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import {
  useAutoconfig,
  useDeleteFetchAccount,
  useFetchNow,
  useSaveFetchAccount,
  useSetSend,
  type FetchAccount,
  type FetchAccountInput,
  type RemoveOptions,
} from "@/hooks/useFetchAccounts";
import { useConnectGoogle, useDisconnectGoogle, useSelectGoogleCalendar, useSyncGoogle } from "@/hooks/useGoogleCalendars";
import { errorMessage } from "@/lib/apiErrors";
import { useTranslations } from "@/lib/i18n";
import { formatNumber } from "@/lib/i18n/format";
import { cn } from "@/lib/utils";
import { getEventColorClasses } from "@/components/calendar/calendarUtils";
import { IdentityRow } from "../Identities";
import { CheckRow, StatusBadge } from "../SettingsUi";
import { formatAgo } from "../format";
import { CleanupPanel, SUGGESTED_DAYS } from "./CleanupPanel";
import { DeliverFolderPicker } from "./DeliverFolder";
import { SignInForm } from "./SignInForm";
import { AddMailPanel } from "./AddMailPanel";
import { ImportPanel, importPercent } from "./ImportPanel";
import { ProviderIcon } from "./ProviderIcon";
import { accountInput, sendsThrough, type AccountsContext, type ConnectedAccount } from "./model";

/** One service of an account: icon, name, what it does, its switch; settings below when on. */
function ServiceRow({
  icon: Icon,
  title,
  description,
  control,
  children,
  testId,
}: {
  icon: ComponentType<{ className?: string }>;
  title: string;
  description?: ReactNode;
  control?: ReactNode;
  children?: ReactNode;
  testId?: string;
}) {
  return (
    <div className="space-y-3 p-4" data-testid={testId}>
      <div className="flex items-start gap-3">
        <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
        <div className="min-w-0 flex-1">
          <div className="text-sm font-medium">{title}</div>
          {description && <div className="mt-0.5 text-xs text-muted-foreground">{description}</div>}
        </div>
        {control && <div className="shrink-0">{control}</div>}
      </div>
      {children && <div className="space-y-3 pl-7">{children}</div>}
    </div>
  );
}

function ComingLater() {
  const t = useTranslations("settings.accounts");
  return <StatusBadge tone="muted">{t("comingLater")}</StatusBadge>;
}

/** The status line under the account's name: last fetch, today's count, errors. */
function MailStatus({ mail }: { mail: FetchAccount }) {
  const t = useTranslations("settings.otherAccounts");
  const ti = useTranslations("settings.accounts.import");
  const failing = mail.last_error && (!mail.last_ok_at || (mail.last_error_at ?? 0) >= mail.last_ok_at);
  if (!mail.enabled) return null;
  return (
    <>
      <p className="text-xs text-muted-foreground" data-testid="account-status">
        {mail.last_ok_at ? t("lastFetch", { ago: formatAgo(mail.last_ok_at).toLocaleLowerCase() }) : t("neverFetched")}
        {" · "}
        {t("fetchedToday", { count: mail.fetched_today })}
        {mail.backfill_pending && ` · ${t("backfillPending")}`}
        {mail.import?.state === "running" && ` · ${ti("cardImporting", { percent: importPercent(mail.import) })}`}
      </p>
      {failing && <p className="text-xs text-destructive">{mail.last_error}</p>}
      {mail.not_delivered > 0 && (
        <p className="text-xs text-amber-700 dark:text-amber-400">
          {t("notDelivered", { count: mail.not_delivered, reason: mail.last_not_delivered ?? "" })}
        </p>
      )}
    </>
  );
}

/**
 * Fetch the account's mail of the last N days once more, skipping what this
 * mailbox already has (by Message-ID): for an account connected later than the
 * old fetching stopped, or after a pause.
 */
function BackfillRow({ mail }: { mail: FetchAccount }) {
  const t = useTranslations("settings.accounts");
  const to = useTranslations("settings.otherAccounts");
  const save = useSaveFetchAccount();
  const fetchNow = useFetchNow();
  const [daysText, setDaysText] = useState("2");
  const days = Math.max(1, Math.min(365, parseInt(daysText, 10) || 2));
  const busy = save.isPending || fetchNow.isPending || mail.backfill_pending;
  const run = () =>
    save.mutate(
      { id: mail.id, input: accountInput(mail, { backfill_days: days }) },
      {
        onSuccess: () =>
          fetchNow.mutate(mail.id, {
            onSuccess: (r) => toast.success(to("fetchedNow", { count: r.fetched })),
            onError: (e) => toast.error(errorMessage(e)),
          }),
        onError: (e) => toast.error(errorMessage(e)),
      },
    );
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <span>{t("backfillLabel")}</span>
      <input
        aria-label={to("backfillDays")}
        inputMode="numeric"
        value={daysText}
        onChange={(e) => setDaysText(e.target.value.replace(/\D/g, ""))}
        className="w-14 rounded-md border border-border bg-background px-2 py-1 text-sm"
      />
      <span>{to("days")}</span>
      <Button type="button" size="sm" variant="outline" onClick={run} disabled={busy}>
        {busy ? <Loader2 className="size-4 animate-spin" /> : <Download className="size-4" />}
        {t("backfillRun")}
      </Button>
    </div>
  );
}

/** Receiving: what is fetched, where it goes, cleanup at the source. */
function ReceiveSettings({ mail, ctx, gmail }: { mail: FetchAccount; ctx: AccountsContext; gmail: boolean }) {
  const t = useTranslations("settings.accounts");
  const to = useTranslations("settings.otherAccounts");
  const save = useSaveFetchAccount();
  const fetchNow = useFetchNow();
  const [cleanupDays, setCleanupDays] = useState(String(mail.cleanup_days ?? SUGGESTED_DAYS));
  const sieveDecides = ctx.lmtp && mail.apply_filters;

  const patch = (p: Partial<FetchAccountInput>) =>
    save.mutate({ id: mail.id, input: accountInput(mail, p) }, { onError: (e) => toast.error(errorMessage(e)) });
  const runFetch = () =>
    fetchNow.mutate(mail.id, {
      onSuccess: (r) => toast.success(to("fetchedNow", { count: r.fetched })),
      onError: (e) => toast.error(errorMessage(e)),
    });
  const days = Math.max(1, Math.min(3650, parseInt(cleanupDays, 10) || SUGGESTED_DAYS));

  return (
    <>
      <div className="divide-y divide-border rounded-md border border-border bg-background px-3">
        <CheckRow checked={mail.fetch_spam} disabled={save.isPending} onChange={() => patch({ fetch_spam: !mail.fetch_spam })}>
          {to("fetchSpam")}
        </CheckRow>
        <CheckRow checked={ctx.lmtp && mail.apply_filters} disabled={!ctx.lmtp || save.isPending} onChange={() => patch({ apply_filters: !mail.apply_filters })}>
          {to("applyFilters")}
        </CheckRow>
        <div className="flex flex-wrap items-center justify-between gap-2 py-2">
          <label htmlFor={`deliver-${mail.id}`} className="text-sm">
            {t("deliverTo")}
          </label>
          <DeliverFolderPicker
            id={`deliver-${mail.id}`}
            value={mail.deliver_folder ?? null}
            disabled={save.isPending}
            onChange={(folder) => patch({ deliver_folder: folder })}
          />
        </div>
        <div className="flex flex-wrap items-center gap-2 py-1">
          <div className="min-w-0 flex-1">
            <CheckRow
              checked={mail.cleanup_days != null}
              disabled={save.isPending}
              onChange={() => patch({ cleanup_days: mail.cleanup_days != null ? null : days })}
            >
              {to("cleanup")}
            </CheckRow>
          </div>
          {mail.cleanup_days != null && (
            <label className="flex items-center gap-2 text-sm">
              {to("keepFor")}
              <input
                aria-label={to("keepDays")}
                inputMode="numeric"
                value={cleanupDays}
                onChange={(e) => setCleanupDays(e.target.value.replace(/\D/g, ""))}
                onBlur={() => days !== mail.cleanup_days && patch({ cleanup_days: days })}
                className="w-16 rounded-md border border-border bg-background px-2 py-1 text-sm"
              />
              {to("days")}
            </label>
          )}
        </div>
      </div>
      <p className="text-xs text-muted-foreground" data-testid="delivery-hint">
        {sieveDecides
          ? t("deliverySieve")
          : mail.deliver_folder
            ? t("deliveryFolder")
            : ctx.lmtp
              ? to("deliveryLmtp")
              : to("deliveryAppend")}
        {mail.cleanup_days != null && ` ${to("cleanupExplained")}`}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" variant="outline" onClick={runFetch} disabled={fetchNow.isPending}>
          {fetchNow.isPending ? <Loader2 className="size-4 animate-spin" /> : <Download className="size-4" />}
          {to("fetchNow")}
        </Button>
      </div>
      <BackfillRow mail={mail} />
      {(gmail || mail.import) && <ImportPanel mail={mail} />}
      {mail.cleanup_days != null && <CleanupPanel account={mail} />}
      {mail.cleanup_days != null && mail.last_cleanup_at != null && (
        <p className="text-xs text-muted-foreground">
          {to("lastCleanup", { ago: formatAgo(mail.last_cleanup_at).toLocaleLowerCase(), count: formatNumber(mail.last_cleanup_moved ?? 0) })}
        </p>
      )}
    </>
  );
}

/** Mail for a calendar-only account: off until its choices are made. */
function AddMailRow({ account, ctx }: { account: ConnectedAccount; ctx: AccountsContext }) {
  const t = useTranslations("settings.accounts");
  const [open, setOpen] = useState(false);
  return (
    <ServiceRow
      icon={Mail}
      title={t("mail")}
      description={t("mailAddHint")}
      testId="service-mail"
      control={<Switch aria-label={t("receive")} checked={open} onChange={() => setOpen(!open)} />}
    >
      {open && <AddMailPanel account={account} ctx={ctx} onCancel={() => setOpen(false)} />}
    </ServiceRow>
  );
}

/** Mail: receive and send, and the sender identity of the account's address. */
function MailService({ account, ctx }: { account: ConnectedAccount; ctx: AccountsContext }) {
  const t = useTranslations("settings.accounts");
  const mail = account.mail;
  const save = useSaveFetchAccount();
  const setSend = useSetSend();
  const autoconfig = useAutoconfig();
  const sending = sendsThrough(account);

  if (!ctx.fetchEnabled) {
    return <ServiceRow icon={Mail} title={t("mail")} description={t("mailUnavailable")} />;
  }

  if (!mail) {
    // A calendar-only Google account: the toggle opens the choices for mail
    // (spam, existing mail, Google sign-in or an app password).
    return <AddMailRow account={account} ctx={ctx} />;
  }

  const toggleReceive = (on: boolean) =>
    save.mutate(
      { id: mail.id, input: accountInput(mail, { enabled: on }) },
      {
        onSuccess: () => toast.success(on ? t("receiveOn") : t("receiveOff")),
        onError: (e) => toast.error(errorMessage(e)),
      },
    );

  const toggleSend = (on: boolean) => {
    const go = (server?: { host: string; port: number; security: string }) =>
      setSend.mutate(
        { id: mail.id, enabled: on, ...server },
        {
          onSuccess: () => toast.success(on ? t("sendOn", { email: account.email }) : t("sendOff")),
          onError: (e) => toast.error(errorMessage(e)),
        },
      );
    // The outgoing server from the lookup is only a suggestion; the server
    // keeps the login to the account's own.
    if (on && mail.auth === "password" && mail.username.includes("@")) {
      autoconfig.mutate(mail.username, {
        onSuccess: (r) => go(r.smtp ? { host: r.smtp.host, port: r.smtp.port, security: r.smtp.security } : undefined),
        onError: () => go(),
      });
    } else {
      go();
    }
  };

  return (
    <>
      <ServiceRow
        icon={Mail}
        title={t("receive")}
        description={t("receiveDescription")}
        testId="service-receive"
        control={<Switch aria-label={t("receive")} checked={mail.enabled} disabled={save.isPending} onChange={toggleReceive} />}
      >
        {mail.enabled && <ReceiveSettings mail={mail} ctx={ctx} gmail={account.provider === "google"} />}
      </ServiceRow>
      <ServiceRow
        icon={Send}
        title={t("send")}
        description={ctx.identitySmtp ? t("sendDescription", { email: account.email }) : t("sendUnavailable")}
        testId="service-send"
        control={
          <Switch
            aria-label={t("send")}
            checked={sending}
            disabled={!ctx.identitySmtp || setSend.isPending || autoconfig.isPending}
            onChange={toggleSend}
          />
        }
      />
      <ServiceRow icon={UserRound} title={t("identity")} description={account.identities.length === 0 ? t("noIdentity") : undefined}>
        {account.identities.length > 0 && (
          <div className="divide-y divide-border rounded-md border border-border bg-background">
            {account.identities.map((i) => (
              <IdentityRow key={i.id} identity={i} sendThrough={false} fixedEmail={i.email.toLowerCase() === account.email.toLowerCase()} />
            ))}
          </div>
        )}
      </ServiceRow>
    </>
  );
}

/** Calendar: Google's calendar connection (one sign-in with mail), or later. */
function CalendarService({ account, ctx }: { account: ConnectedAccount; ctx: AccountsContext }) {
  const t = useTranslations("settings.accounts");
  const tcal = useTranslations("settings.calendars");
  const connect = useConnectGoogle();
  const disconnect = useDisconnectGoogle();
  const select = useSelectGoogleCalendar();
  const sync = useSyncGoogle();
  const cal = account.calendar;

  if (account.provider !== "google") {
    return <ServiceRow icon={CalendarDays} title={t("calendar")} description={t("calendarLater")} control={<ComingLater />} />;
  }
  if (!ctx.googleConfigured) {
    return <ServiceRow icon={CalendarDays} title={t("calendar")} description={t("calendarNotConfigured")} />;
  }

  const toggle = (on: boolean) => {
    if (on) {
      connect.mutate(account.email, { onError: (e) => toast.error(errorMessage(e)) });
    } else if (cal && window.confirm(tcal("confirmDisconnect", { email: cal.email }))) {
      disconnect.mutate(cal.id, { onError: (e) => toast.error(errorMessage(e)) });
    }
  };

  return (
    <ServiceRow
      icon={CalendarDays}
      title={t("calendar")}
      description={cal ? t("calendarOn") : t("calendarOff")}
      testId="service-calendar"
      control={<Switch aria-label={t("calendar")} checked={cal != null} disabled={connect.isPending || disconnect.isPending} onChange={toggle} />}
    >
      {cal &&
        (cal.calendars.length === 0 ? (
          <p className="text-xs text-muted-foreground">{tcal("fetching")}</p>
        ) : (
          <>
            <ul className="divide-y divide-border rounded-md border border-border bg-background">
              {cal.calendars.map((c) => (
                <li key={c.calendar_id}>
                  <label className="flex cursor-pointer items-center gap-3 px-3 py-2 text-sm">
                    <input
                      type="checkbox"
                      checked={c.selected}
                      disabled={select.isPending}
                      onChange={(e) => select.mutate({ account_id: cal.id, calendar_id: c.calendar_id, selected: e.target.checked })}
                    />
                    <span
                      className={cn("size-3 shrink-0 rounded-full", getEventColorClasses(null).bg)}
                      style={c.color ? { backgroundColor: c.color } : undefined}
                    />
                    <span className="min-w-0 flex-1 truncate">{c.summary}</span>
                    {c.primary && <span className="text-[11px] text-muted-foreground">{tcal("primary")}</span>}
                    {(c.access_role === "reader" || c.access_role === "freeBusyReader") && (
                      <span className="text-[11px] text-muted-foreground">{tcal("readOnly")}</span>
                    )}
                  </label>
                </li>
              ))}
            </ul>
            <Button variant="outline" size="sm" onClick={() => sync.mutate()} disabled={sync.isPending}>
              <RefreshCw className={cn("size-4", sync.isPending && "animate-spin")} /> {tcal("updateNow")}
            </Button>
          </>
        ))}
    </ServiceRow>
  );
}

/** Removing an account: what happens to its identity and calendar; local mail stays. */
function RemovePanel({ account, onCancel }: { account: ConnectedAccount; onCancel: () => void }) {
  const t = useTranslations("settings.accounts");
  const tc = useTranslations("common");
  const remove = useDeleteFetchAccount();
  const disconnect = useDisconnectGoogle();
  const [opts, setOpts] = useState<RemoveOptions>({ identity: "keep", calendar: "keep" });
  const mail = account.mail;

  const go = () => {
    const done = { onSuccess: () => toast.success(t("removed", { name: account.name })), onError: (e: Error) => toast.error(errorMessage(e)) };
    if (mail) remove.mutate({ id: mail.id, ...opts }, done);
    else if (account.calendar) disconnect.mutate(account.calendar.id, done);
  };

  const choice = (name: keyof RemoveOptions, value: string, label: string) => (
    <label className="flex items-center gap-2 text-sm">
      <input type="radio" name={`${name}-${account.key}`} checked={opts[name] === value} onChange={() => setOpts((o) => ({ ...o, [name]: value }))} />
      {label}
    </label>
  );

  return (
    <div className="space-y-3 border-t border-border bg-destructive/5 p-4" data-testid="remove-panel" role="group" aria-label={t("removeTitle", { name: account.name })}>
      <p className="text-sm font-medium">{t("removeTitle", { name: account.name })}</p>
      {mail && account.identities.length > 0 && (
        <fieldset className="space-y-1">
          <legend className="mb-1 text-xs font-medium text-muted-foreground">{t("removeIdentity")}</legend>
          {choice("identity", "keep", t("removeIdentityKeep"))}
          {choice("identity", "delete", t("removeIdentityDelete"))}
        </fieldset>
      )}
      {mail && account.calendar && (
        <fieldset className="space-y-1">
          <legend className="mb-1 text-xs font-medium text-muted-foreground">{t("removeCalendar")}</legend>
          {choice("calendar", "keep", t("removeCalendarKeep"))}
          {choice("calendar", "disconnect", t("removeCalendarDisconnect"))}
        </fieldset>
      )}
      <p className="text-xs text-muted-foreground">{mail ? t("removeMailStays") : t("removeCalendarOnly")}</p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="destructive" size="sm" onClick={go} disabled={remove.isPending || disconnect.isPending}>
          {(remove.isPending || disconnect.isPending) && <Loader2 className="size-4 animate-spin" />}
          {t("remove")}
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
          {tc("cancel")}
        </Button>
      </div>
    </div>
  );
}

/** One connected account as a card: who it is, how it is doing, its services. */
export function AccountCard({ account, ctx }: { account: ConnectedAccount; ctx: AccountsContext }) {
  const t = useTranslations("settings.accounts");
  const to = useTranslations("settings.otherAccounts");
  const [panel, setPanel] = useState<"remove" | "signin" | null>(null);
  const mail = account.mail;
  const failing = mail?.enabled && mail.last_error && (!mail.last_ok_at || (mail.last_error_at ?? 0) >= mail.last_ok_at);
  const services = [mail?.enabled && t("receive"), sendsThrough(account) && t("send"), account.calendar && t("calendar")].filter(Boolean);

  return (
    <article className="overflow-hidden rounded-xl border border-border bg-card/40 shadow-sm" data-testid="account-card" aria-label={account.name}>
      <header className="flex flex-wrap items-start gap-3 p-4">
        <ProviderIcon provider={account.provider} />
        <div className="min-w-0 flex-1 basis-40 space-y-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="truncate text-sm font-semibold">{account.name}</h3>
            <StatusBadge tone={failing ? "error" : services.length ? "ok" : "muted"}>
              {failing ? to("statusError") : services.length ? services.join(" · ") : to("statusOff")}
            </StatusBadge>
          </div>
          {account.name !== account.email && <p className="truncate text-xs text-muted-foreground">{account.email}</p>}
          {mail && <MailStatus mail={mail} />}
        </div>
        <div className="flex items-center gap-1">
          {mail && (
            <Button type="button" size="icon" variant="ghost" aria-label={t("signInSettings", { name: account.name })} title={t("signInSettingsShort")} onClick={() => setPanel(panel === "signin" ? null : "signin")}>
              <KeyRound className="size-4" />
            </Button>
          )}
          <Button type="button" size="icon" variant="ghost" aria-label={t("removeTitle", { name: account.name })} title={t("remove")} onClick={() => setPanel(panel === "remove" ? null : "remove")}>
            <Trash2 className="size-4" />
          </Button>
        </div>
      </header>
      {panel === "signin" && mail && (
        <div className="border-t border-border p-4">
          <SignInForm account={mail} ctx={ctx} onDone={() => setPanel(null)} />
        </div>
      )}
      <div className="divide-y divide-border border-t border-border">
        <MailService account={account} ctx={ctx} />
        <CalendarService account={account} ctx={ctx} />
        <ServiceRow icon={Contact} title={t("contacts")} description={t("contactsLater")} control={<ComingLater />} />
      </div>
      {panel === "remove" && <RemovePanel account={account} onCancel={() => setPanel(null)} />}
    </article>
  );
}
