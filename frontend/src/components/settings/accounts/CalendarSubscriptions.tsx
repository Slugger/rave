"use client";

import { useState } from "react";
import { AlertTriangle, CalendarSync, Loader2, Pencil, Plus, RefreshCw, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { DemoLocked, LOCKED_CLASS, useDemo } from "@/components/shared/DemoLocked";
import { getEventColorClasses } from "@/components/calendar/calendarUtils";
import {
  useCalendarSubscriptions,
  useRefreshSubscription,
  useRemoveSubscription,
  useSubscriptionDialog,
  useUpdateSubscription,
  type CalendarSubscription,
} from "@/hooks/useCalendarSubscriptions";
import { ApiRequestError, errorMessage } from "@/lib/apiErrors";
import { useTranslations } from "@/lib/i18n";
import { formatAgo } from "../format";
import { SettingsSection } from "../SettingsUi";

type T = ReturnType<typeof useTranslations<"calendar.subscriptions">>;

/** Fetch error codes (backend `calendar::http::codes`) → key in `errors`. */
const ERROR_KEYS: Record<string, string> = {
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
};

/** A fetch error code in words. */
export function subscriptionError(t: T, code: string | null, detail: string | null): string {
  const key = (code && ERROR_KEYS[code]) || "unknown";
  return t(`errors.${key}` as "errors.unknown", { detail: detail ?? "" });
}

/** The warnings of the last copy (see the backend's `SubscriptionView::warning`). */
export function subscriptionWarnings(t: T, warning: string | null): string[] {
  if (!warning) return [];
  const parts = warning.split(",").filter(Boolean);
  const zones = parts.filter((p) => p.startsWith("unknown_zone:")).map((p) => p.slice("unknown_zone:".length));
  const out: string[] = [];
  if (zones.length) out.push(t("warnUnknownZone", { zones: zones.join(", ") }));
  if (parts.includes("truncated")) out.push(t("warnTruncated"));
  const skipped = parts.find((p) => p.startsWith("skipped:"));
  if (skipped) out.push(t("warnSkipped", { count: Number(skipped.slice("skipped:".length)) || 0 }));
  return out;
}

/** The status line: updated when, fetching, or what went wrong (and the copy shown meanwhile). */
export function subscriptionStatus(t: T, s: CalendarSubscription): string {
  if (s.refreshing) return t("refreshing");
  if (s.status === "pending") return t("pending");
  if (s.status === "error") {
    const reason = t("notUpdated", { reason: subscriptionError(t, s.error, s.error_detail) });
    return s.last_ok_at ? `${reason}; ${t("lastGood", { time: formatAgo(s.last_ok_at) })}` : reason;
  }
  return s.last_ok_at ? t("updated", { time: formatAgo(s.last_ok_at) }) : t("pending");
}

function Row({ s }: { s: CalendarSubscription }) {
  const t = useTranslations("calendar.subscriptions");
  const tc = useTranslations("common");
  const update = useUpdateSubscription();
  const refresh = useRefreshSubscription();
  const remove = useRemoveSubscription();
  const openEdit = useSubscriptionDialog((d) => d.openEdit);
  const [confirming, setConfirming] = useState(false);
  const warnings = subscriptionWarnings(t, s.warning);

  const refreshNow = () =>
    refresh.mutate(s.id, {
      onError: (err) => toast.error(err instanceof ApiRequestError && err.code === "CALENDAR_SUBSCRIPTION_BUSY" ? t("busy") : errorMessage(err)),
    });

  return (
    <li className="space-y-2 px-4 py-3" data-testid="subscription-row">
      <div className="flex flex-wrap items-center gap-3">
        <span className={`size-3 shrink-0 rounded-full ${getEventColorClasses(s.color).dot}`} aria-hidden />
        <div className="min-w-0 flex-1 basis-48">
          <div className="truncate text-sm font-medium">{s.name}</div>
          <div className="truncate text-xs text-muted-foreground">
            {s.host} · {t("events", { count: s.events })}
          </div>
          <div className={`text-xs ${s.status === "error" ? "text-destructive" : "text-muted-foreground"}`} role="status">
            {subscriptionStatus(t, s)}
          </div>
        </div>
        <Switch
          checked={s.visible}
          onChange={(visible) => update.mutate({ id: s.id, visible })}
          aria-label={t("visible", { name: s.name })}
        />
        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={refreshNow}
            disabled={refresh.isPending || s.refreshing}
            aria-label={t("refreshNow")}
            title={t("refreshNow")}
          >
            {refresh.isPending || s.refreshing ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}
          </Button>
          <Button variant="ghost" size="icon-sm" onClick={() => openEdit(s.id)} aria-label={tc("edit")} title={tc("edit")}>
            <Pencil className="size-4" />
          </Button>
          <Button variant="ghost" size="icon-sm" onClick={() => setConfirming(true)} aria-label={tc("remove")} title={tc("remove")}>
            <Trash2 className="size-4" />
          </Button>
        </div>
      </div>
      {warnings.map((w) => (
        <p key={w} className="flex items-start gap-1.5 text-xs text-amber-700 dark:text-amber-400">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
          {w}
        </p>
      ))}
      {confirming && (
        <div role="alertdialog" aria-label={tc("remove")} className="flex flex-wrap items-center gap-2 rounded-md bg-muted/60 p-3 text-sm">
          <p className="min-w-48 flex-1">{t("confirmRemove", { name: s.name })}</p>
          <Button variant="outline" size="sm" onClick={() => setConfirming(false)}>
            {tc("cancel")}
          </Button>
          <Button
            variant="destructive"
            size="sm"
            disabled={remove.isPending}
            onClick={() =>
              remove.mutate(s.id, {
                onSuccess: () => toast.success(t("removed")),
                onError: (err) => toast.error(errorMessage(err)),
                onSettled: () => setConfirming(false),
              })
            }
          >
            {tc("remove")}
          </Button>
        </div>
      )}
    </li>
  );
}

/**
 * Settings → Accounts: calendar subscriptions as a compact list under their
 * own heading (they are not accounts, and people have many): colour, name,
 * host, how many events, when updated or what went wrong, a visibility
 * switch, refresh now, edit and remove. Hidden where the server does not
 * fetch them; in the demo shown with a disabled Add.
 */
export function CalendarSubscriptions() {
  const t = useTranslations("calendar.subscriptions");
  const { data, isLoading } = useCalendarSubscriptions();
  const openNew = useSubscriptionDialog((d) => d.openNew);
  const demo = useDemo();
  // The demo does not fetch subscriptions: the heading and a disabled Add
  // with why, so visitors see that Rave has them.
  if (demo) {
    return (
      <SettingsSection
        id="setting-calendar-subscriptions"
        title={t("title")}
        description={t("description")}
        card={false}
        actions={
          <DemoLocked reason="lockedServers">
            {(locked) => (
              <Button variant="outline" size="sm" className={LOCKED_CLASS} {...locked}>
                <Plus className="size-4" />
                {t("add")}
              </Button>
            )}
          </DemoLocked>
        }
      >
        {null}
      </SettingsSection>
    );
  }
  if (isLoading || !data?.available) return null;
  return (
    <SettingsSection
      id="setting-calendar-subscriptions"
      title={t("title")}
      description={t("description")}
      card={false}
      actions={
        <Button variant="outline" size="sm" onClick={() => openNew()}>
          <Plus className="size-4" />
          {t("add")}
        </Button>
      }
    >
      {data.subscriptions.length === 0 ? (
        <div className="flex items-center justify-center gap-2 rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
          <CalendarSync className="size-4 shrink-0" />
          {t("none")}
        </div>
      ) : (
        <ul className="divide-y divide-border rounded-xl border border-border bg-card/40">
          {data.subscriptions.map((s) => (
            <Row key={s.id} s={s} />
          ))}
        </ul>
      )}
    </SettingsSection>
  );
}
