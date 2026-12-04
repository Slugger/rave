"use client";

import { useEffect, useState } from "react";
import { Check, Download, Loader2, Pencil, Plus, Search, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  useAutoconfig,
  useCleanup,
  useDeleteFetchAccount,
  useFetchAccounts,
  useFetchNow,
  useOAuthStart,
  useSaveFetchAccount,
  useTestFetchAccount,
  type AutoconfigResult,
  type CleanupPlan,
  type FetchAccount,
  type FetchAccountInput,
  type FetchSecurity,
  type FetchTestResult,
} from "@/hooks/useFetchAccounts";
import { errorMessage } from "@/lib/apiErrors";
import { translate, useTranslations } from "@/lib/i18n";
import { formatNumber } from "@/lib/i18n/format";
import { formatAgo } from "./format";
import {
  CheckRow,
  SettingsLoading,
  SettingsPage,
  SettingsSection,
  StatusBadge,
  fieldLabelClass,
  inputClass,
  selectClass,
} from "./SettingsUi";

const SUGGESTED_DAYS = 7;

const FOUND_VIA = {
  ispdb: "foundViaIspdb",
  autoconfig: "foundViaAutoconfig",
  srv: "foundViaSrv",
  provider: "foundViaProvider",
} as const;

const PROVIDER_NAME: Record<string, string> = { google: "Google", microsoft: "Microsoft" };

/** Back from a provider's sign-in: `?fetch_oauth=<outcome>`. */
const OAUTH_OUTCOMES = {
  connected: ["oauthConnected", "success"],
  cancelled: ["oauthCancelled", "error"],
  expired: ["oauthExpired", "error"],
  imap: ["oauthImap", "error"],
  limit: ["oauthLimit", "error"],
  unavailable: ["oauthFailed", "error"],
  failed: ["oauthFailed", "error"],
} as const;

const APP_PASSWORD_HINT = {
  google: "hintAppPasswordGoogle",
  icloud: "hintAppPasswordIcloud",
  yahoo: "hintAppPasswordYahoo",
} as const;
const DEFAULT_PORT: Record<FetchSecurity, number> = { tls: 993, starttls: 143, plain: 143 };

interface FormState {
  name: string;
  email: string;
  host: string;
  port: string;
  security: FetchSecurity;
  username: string;
  password: string;
  fetchSpam: boolean;
  applyFilters: boolean;
  enabled: boolean;
  cleanup: boolean;
  cleanupDays: string;
  backfill: boolean;
  backfillDays: string;
}

const emptyForm: FormState = {
  name: "",
  email: "",
  host: "",
  port: "993",
  security: "tls",
  username: "",
  password: "",
  fetchSpam: false,
  applyFilters: true,
  enabled: true,
  cleanup: false,
  cleanupDays: String(SUGGESTED_DAYS),
  backfill: false,
  backfillDays: String(SUGGESTED_DAYS),
};

function formFrom(a: FetchAccount): FormState {
  return {
    ...emptyForm,
    name: a.name,
    email: a.username.includes("@") ? a.username : "",
    host: a.host,
    port: String(a.port),
    security: a.security,
    username: a.username,
    fetchSpam: a.fetch_spam,
    applyFilters: a.apply_filters,
    enabled: a.enabled,
    cleanup: a.cleanup_days != null,
    cleanupDays: String(a.cleanup_days ?? SUGGESTED_DAYS),
  };
}

const days = (s: string) => Math.max(1, Math.min(3650, parseInt(s, 10) || SUGGESTED_DAYS));

function toInput(f: FormState): FetchAccountInput {
  return {
    name: f.name.trim(),
    host: f.host.trim(),
    port: parseInt(f.port, 10) || DEFAULT_PORT[f.security],
    security: f.security,
    username: f.username.trim(),
    password: f.password || undefined,
    fetch_spam: f.fetchSpam,
    enabled: f.enabled,
    apply_filters: f.applyFilters,
    cleanup_days: f.cleanup ? days(f.cleanupDays) : null,
    backfill_days: f.backfill ? Math.min(365, days(f.backfillDays)) : null,
  };
}

/** The add / edit form. */
function AccountForm({
  account,
  lmtp,
  allowPlain,
  oauth,
  onDone,
}: {
  account?: FetchAccount;
  lmtp: boolean;
  allowPlain: boolean;
  /** Providers offering "Sign in with ...". */
  oauth: string[];
  onDone: () => void;
}) {
  const t = useTranslations("settings.otherAccounts");
  const tc = useTranslations("common");
  const [form, setForm] = useState<FormState>(account ? formFrom(account) : emptyForm);
  const [found, setFound] = useState<AutoconfigResult | null>(null);
  const [tested, setTested] = useState<FetchTestResult | null>(null);
  const [testError, setTestError] = useState<string | null>(null);
  const autoconfig = useAutoconfig();
  const test = useTestFetchAccount();
  const save = useSaveFetchAccount();
  const oauthStart = useOAuthStart();
  const viaOauth = !!account && account.auth !== "password";
  const set = (patch: Partial<FormState>) => {
    setForm((f) => ({ ...f, ...patch }));
    setTested(null);
    setTestError(null);
  };

  const findServer = () => {
    const email = form.email.trim();
    if (!email.includes("@")) return;
    autoconfig.mutate(email, {
      onSuccess: (r) => {
        setFound(r);
        const s = r.server;
        set({
          username: s?.username ?? email,
          name: form.name || email,
          ...(s ? { host: s.host, port: String(s.port), security: s.security } : {}),
        });
      },
      onError: (e) => toast.error(errorMessage(e)),
    });
  };

  const runTest = () => {
    test.mutate(
      { ...toInput(form), id: account?.id },
      {
        onSuccess: (r) => setTested(r),
        onError: (e) => setTestError(errorMessage(e)),
      },
    );
  };

  const submit = () => {
    save.mutate(
      { id: account?.id, input: toInput(form) },
      {
        onSuccess: () => {
          toast.success(account ? t("saved") : t("added"));
          onDone();
        },
        onError: (e) => setTestError(errorMessage(e)),
      },
    );
  };

  const signIn = (provider: string) => {
    const input = toInput(form);
    oauthStart.mutate(
      {
        provider,
        options: {
          name: input.name,
          fetch_spam: input.fetch_spam,
          apply_filters: input.apply_filters,
          cleanup_days: input.cleanup_days,
          backfill_days: input.backfill_days,
        },
      },
      { onError: (e) => setTestError(errorMessage(e)) },
    );
  };

  const ready = form.host.trim() && form.username.trim() && (account || form.password);
  // The provider an address belongs to, when it can sign in with OAuth here.
  const suggested = found?.provider && oauth.includes(found.provider) ? found.provider : null;
  const hintKey =
    found?.hint === "oauth"
      ? "hintOauth"
      : found?.hint === "app_password" && found.provider && found.provider !== "microsoft"
        ? APP_PASSWORD_HINT[found.provider]
        : null;

  return (
    <div className="space-y-4 rounded-lg border border-border bg-accent/30 p-4" data-testid="fetch-account-form">
      {!account && (
        <div>
          <label htmlFor="fetch-email" className={fieldLabelClass}>
            {t("email")}
          </label>
          <div className="flex gap-2">
            <input
              id="fetch-email"
              type="email"
              autoComplete="off"
              value={form.email}
              onChange={(e) => set({ email: e.target.value })}
              onKeyDown={(e) => e.key === "Enter" && findServer()}
              className={inputClass}
              placeholder={t("emailPlaceholder")}
            />
            <Button type="button" variant="outline" onClick={findServer} disabled={autoconfig.isPending || !form.email.includes("@")}>
              {autoconfig.isPending ? <Loader2 className="size-4 animate-spin" /> : <Search className="size-4" />}
              {t("findServer")}
            </Button>
          </div>
          {found && (
            <p className="mt-1 text-xs text-muted-foreground">
              {found.server ? t(FOUND_VIA[found.server.source]) : t("notFound")}
            </p>
          )}
          {hintKey && !suggested && <p className="mt-1 text-xs text-amber-700 dark:text-amber-400">{t(hintKey)}</p>}
          {oauth.length > 0 && (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              {oauth.map((p) => (
                <Button
                  key={p}
                  type="button"
                  variant={suggested === p ? "default" : "outline"}
                  onClick={() => signIn(p)}
                  disabled={oauthStart.isPending}
                >
                  {t("signInWith", { provider: PROVIDER_NAME[p] ?? p })}
                </Button>
              ))}
              <span className="text-xs text-muted-foreground">{t("signInHint")}</span>
            </div>
          )}
        </div>
      )}

      {viaOauth && (
        <p className="text-sm text-muted-foreground">
          {t("signedInWith", { provider: PROVIDER_NAME[account.auth] ?? account.auth, user: account.username })}
        </p>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <div className={viaOauth ? "sm:col-span-2" : undefined}>
          <label htmlFor="fetch-name" className={fieldLabelClass}>{t("name")}</label>
          <input id="fetch-name" value={form.name} onChange={(e) => set({ name: e.target.value })} className={inputClass} placeholder={t("namePlaceholder")} />
        </div>
        {!viaOauth && (
          <>
        <div>
          <label htmlFor="fetch-username" className={fieldLabelClass}>{t("username")}</label>
          <input id="fetch-username" autoComplete="off" value={form.username} onChange={(e) => set({ username: e.target.value })} className={inputClass} />
        </div>
        <div>
          <label htmlFor="fetch-host" className={fieldLabelClass}>{t("host")}</label>
          <input id="fetch-host" autoComplete="off" value={form.host} onChange={(e) => set({ host: e.target.value })} className={inputClass} placeholder="imap.example.com" />
        </div>
        <div className="flex gap-2">
          <div className="w-24">
            <label htmlFor="fetch-port" className={fieldLabelClass}>{t("port")}</label>
            <input id="fetch-port" inputMode="numeric" value={form.port} onChange={(e) => set({ port: e.target.value.replace(/\D/g, "") })} className={inputClass} />
          </div>
          <div className="min-w-0 flex-1">
            <label htmlFor="fetch-security" className={fieldLabelClass}>{t("security")}</label>
            <select
              id="fetch-security"
              value={form.security}
              onChange={(e) => {
                const security = e.target.value as FetchSecurity;
                set({ security, port: String(DEFAULT_PORT[security]) });
              }}
              className={`${selectClass} w-full py-2`}
            >
              <option value="tls">{t("securityTls")}</option>
              <option value="starttls">{t("securityStarttls")}</option>
              {(allowPlain || form.security === "plain") && <option value="plain">{t("securityPlain")}</option>}
            </select>
          </div>
        </div>
        <div className="sm:col-span-2">
          <label htmlFor="fetch-password" className={fieldLabelClass}>{t("password")}</label>
          <input
            id="fetch-password"
            type="password"
            autoComplete="new-password"
            value={form.password}
            onChange={(e) => set({ password: e.target.value })}
            className={inputClass}
            placeholder={account ? t("passwordKeep") : undefined}
          />
          <p className="mt-1 text-xs text-muted-foreground">{t("passwordHint")}</p>
        </div>
          </>
        )}
      </div>

      <div className="divide-y divide-border rounded-md border border-border bg-background px-3">
        <CheckRow checked={form.enabled} onChange={() => set({ enabled: !form.enabled })}>
          {t("enabled")}
        </CheckRow>
        <CheckRow checked={form.fetchSpam} onChange={() => set({ fetchSpam: !form.fetchSpam })}>
          {t("fetchSpam")}
        </CheckRow>
        <CheckRow checked={form.applyFilters} disabled={!lmtp} onChange={() => set({ applyFilters: !form.applyFilters })}>
          {t("applyFilters")}
        </CheckRow>
        {!account && (
          <div className="flex flex-wrap items-center gap-2 py-1">
            <div className="min-w-0 flex-1">
              <CheckRow checked={form.backfill} onChange={() => set({ backfill: !form.backfill })}>
                {t("backfill")}
              </CheckRow>
            </div>
            {form.backfill && (
              <input
                aria-label={t("backfillDays")}
                inputMode="numeric"
                value={form.backfillDays}
                onChange={(e) => set({ backfillDays: e.target.value.replace(/\D/g, "") })}
                className={`${inputClass} w-20`}
              />
            )}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2 py-1">
          <div className="min-w-0 flex-1">
            <CheckRow checked={form.cleanup} onChange={() => set({ cleanup: !form.cleanup })}>
              {t("cleanup")}
            </CheckRow>
          </div>
          {form.cleanup && (
            <label className="flex items-center gap-2 text-sm">
              {t("keepFor")}
              <input
                aria-label={t("keepDays")}
                inputMode="numeric"
                value={form.cleanupDays}
                onChange={(e) => set({ cleanupDays: e.target.value.replace(/\D/g, "") })}
                className={`${inputClass} w-20`}
              />
              {t("days")}
            </label>
          )}
        </div>
      </div>
      <p className="text-xs text-muted-foreground">
        {lmtp ? t("deliveryLmtp") : t("deliveryAppend")} {!account && t("onlyNew")} {form.cleanup && t("cleanupExplained")}
      </p>

      {tested && (
        <p className="flex items-center gap-1.5 text-sm text-green-700 dark:text-green-400" role="status">
          <Check className="size-4" />
          {t("testOk", { folders: tested.folders })}
          {tested.spam_folder && ` ${t("testSpam", { folder: tested.spam_folder })}`}
        </p>
      )}
      {testError && (
        <p className="text-sm text-destructive" role="alert">
          {testError}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="outline" onClick={runTest} disabled={!(ready || viaOauth) || test.isPending}>
          {test.isPending && <Loader2 className="size-4 animate-spin" />}
          {t("test")}
        </Button>
        <Button type="button" onClick={submit} disabled={!(ready || viaOauth) || save.isPending}>
          {save.isPending ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />}
          {tc("save")}
        </Button>
        <Button type="button" variant="ghost" onClick={onDone}>
          {tc("cancel")}
        </Button>
      </div>
    </div>
  );
}

/** Preview / run of a cleanup at the source. */
function CleanupPanel({ account }: { account: FetchAccount }) {
  const t = useTranslations("settings.otherAccounts");
  const cleanup = useCleanup();
  const [plan, setPlan] = useState<CleanupPlan | null>(null);
  const keep = account.cleanup_days ?? SUGGESTED_DAYS;

  const run = (execute: boolean) => {
    if (execute && !window.confirm(t("confirmCleanup", { days: keep, name: account.name }))) return;
    cleanup.mutate(
      { id: account.id, days: keep, execute },
      {
        onSuccess: (p) => {
          setPlan(p);
          if (execute) toast.success(t("cleanedUp", { count: p.moved }));
        },
        onError: (e) => toast.error(errorMessage(e)),
      },
    );
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" variant="outline" onClick={() => run(false)} disabled={cleanup.isPending}>
          {cleanup.isPending && <Loader2 className="size-4 animate-spin" />}
          {t("preview")}
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={() => run(true)} disabled={cleanup.isPending}>
          {t("cleanupNow")}
        </Button>
      </div>
      {plan && (
        <div className="space-y-1 text-xs text-muted-foreground" data-testid="cleanup-plan">
          <p>
            {plan.moved > 0
              ? t("planMoved", { count: plan.moved, trash: plan.trash ?? "" })
              : t(plan.trash ? "planToTrash" : "planToDelete", {
                  count: plan.by_ledger + plan.by_local,
                  trash: plan.trash ?? "",
                  days: keep,
                })}{" "}
            {t("planWhy", { fetched: plan.by_ledger, here: plan.by_local })}
          </p>
          <p>{t("planKept", { count: plan.kept })}</p>
          {plan.not_delivered > 0 && <p>{t("planNotDelivered", { count: plan.not_delivered })}</p>}
          {plan.capped && <p>{t("planCapped")}</p>}
          {plan.kept_examples.length > 0 && (
            <ul className="max-h-40 list-disc overflow-y-auto pl-5">
              {plan.kept_examples.map((m, i) => (
                <li key={i}>
                  {m.subject || t("noSubject")} — {m.from} ({m.folder}):{" "}
                  {m.reason === "not_delivered"
                    ? t("keptNotDelivered", { reason: m.detail ?? "" })
                    : m.reason === "different"
                      ? t("keptDifferent")
                      : t("keptNotHere")}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

function AccountCard({ account, onEdit }: { account: FetchAccount; onEdit: () => void }) {
  const t = useTranslations("settings.otherAccounts");
  const tc = useTranslations("common");
  const fetchNow = useFetchNow();
  const remove = useDeleteFetchAccount();
  const failing = account.last_error && (!account.last_ok_at || (account.last_error_at ?? 0) >= account.last_ok_at);

  const runFetch = () =>
    fetchNow.mutate(account.id, {
      onSuccess: (r) => toast.success(t("fetchedNow", { count: r.fetched })),
      onError: (e) => toast.error(errorMessage(e)),
    });
  const del = () => {
    if (!window.confirm(t("confirmRemove", { name: account.name }))) return;
    remove.mutate(account.id, { onError: (e) => toast.error(errorMessage(e)) });
  };

  return (
    <div className="space-y-3 p-4" data-testid="fetch-account">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="truncate text-sm font-medium">{account.name}</span>
            <StatusBadge tone={!account.enabled ? "muted" : failing ? "error" : "ok"}>
              {!account.enabled ? t("statusOff") : failing ? t("statusError") : t("statusOk")}
            </StatusBadge>
          </div>
          <p className="truncate text-xs text-muted-foreground">
            {account.username} · {account.host}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {account.last_ok_at ? t("lastFetch", { ago: formatAgo(account.last_ok_at).toLocaleLowerCase() }) : t("neverFetched")}
            {" · "}
            {t("fetchedToday", { count: account.fetched_today })}
            {account.backfill_pending && ` · ${t("backfillPending")}`}
          </p>
          {failing && <p className="mt-1 text-xs text-destructive">{account.last_error}</p>}
          {account.not_delivered > 0 && (
            <p className="mt-1 text-xs text-amber-700 dark:text-amber-400">
              {t("notDelivered", { count: account.not_delivered, reason: account.last_not_delivered ?? "" })}
            </p>
          )}
          {account.cleanup_days != null && (
            <p className="mt-1 text-xs text-muted-foreground">
              {t("cleanupOn", { days: account.cleanup_days })}
              {account.last_cleanup_at != null &&
                ` · ${t("lastCleanup", { ago: formatAgo(account.last_cleanup_at).toLocaleLowerCase(), count: formatNumber(account.last_cleanup_moved ?? 0) })}`}
            </p>
          )}
        </div>
        <div className="flex items-center gap-1">
          <Button type="button" size="sm" variant="outline" onClick={runFetch} disabled={fetchNow.isPending || !account.enabled}>
            {fetchNow.isPending ? <Loader2 className="size-4 animate-spin" /> : <Download className="size-4" />}
            {t("fetchNow")}
          </Button>
          <Button type="button" size="icon" variant="ghost" aria-label={tc("edit")} onClick={onEdit}>
            <Pencil className="size-4" />
          </Button>
          <Button type="button" size="icon" variant="ghost" aria-label={tc("delete")} onClick={del}>
            <Trash2 className="size-4" />
          </Button>
        </div>
      </div>
      <CleanupPanel account={account} />
    </div>
  );
}

/** Settings → Mail → Other accounts: fetch mail from other IMAP accounts. */
export function OtherAccountsSettings() {
  const t = useTranslations("settings.otherAccounts");
  const { data, isLoading, isError } = useFetchAccounts();
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<number | null>(null);

  // Back from a provider's sign-in: say how it went, then drop the note from the URL.
  useEffect(() => {
    const m = window.location.search.match(/[?&]fetch_oauth=(\w+)/);
    if (!m) return;
    const [key, kind] = OAUTH_OUTCOMES[m[1] as keyof typeof OAUTH_OUTCOMES] ?? OAUTH_OUTCOMES.failed;
    const text = translate("settings.otherAccounts")(key);
    if (kind === "success") toast.success(text);
    else toast.error(text);
    history.replaceState(null, "", window.location.pathname + window.location.hash);
  }, []);

  if (isLoading) return <SettingsLoading label={t("loading")} />;

  const lmtp = data?.lmtp ?? false;
  const allowPlain = data?.allow_plain ?? false;
  const accounts = data?.accounts ?? [];
  const oauth = data?.oauth ?? [];

  return (
    <SettingsPage
      title={t("title")}
      description={t("description")}
      actions={
        !adding && (
          <Button type="button" onClick={() => setAdding(true)}>
            <Plus className="size-4" />
            {t("add")}
          </Button>
        )
      }
    >
      {isError && <p className="text-sm text-destructive">{t("loadFailed")}</p>}
      {adding && <AccountForm lmtp={lmtp} allowPlain={allowPlain} oauth={oauth} onDone={() => setAdding(false)} />}
      <SettingsSection id="setting-other-accounts" title={t("accounts")} description={lmtp ? t("deliveryLmtp") : t("deliveryAppend")}>
        {accounts.length === 0 ? (
          <p className="p-4 text-sm text-muted-foreground">{t("none")}</p>
        ) : (
          accounts.map((a) =>
            editing === a.id ? (
              <div key={a.id} className="p-2">
                <AccountForm account={a} lmtp={lmtp} allowPlain={allowPlain} oauth={oauth} onDone={() => setEditing(null)} />
              </div>
            ) : (
              <AccountCard key={a.id} account={a} onEdit={() => setEditing(a.id)} />
            ),
          )
        )}
      </SettingsSection>
    </SettingsPage>
  );
}
