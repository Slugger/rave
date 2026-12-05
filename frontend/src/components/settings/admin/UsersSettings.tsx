"use client";

import { useState } from "react";
import { Loader2, ShieldAlert, ShieldX, UserPlus } from "lucide-react";
import { toast } from "sonner";
import { ApiRequestError, errorMessage } from "@/lib/apiErrors";
import { useAddUser, useAdminLog, useAdminUsers, useResetPassword, useSetUserDisabled } from "@/hooks/useAdmin";
import { useMfaStatus } from "@/hooks/useMfa";
import { useAuthStore } from "@/stores/useAuthStore";
import { useUiStore } from "@/stores/useUiStore";
import { Button } from "@/components/ui/button";
import { useTranslations } from "@/lib/i18n";
import type { AdminUser, OneTimePassword } from "@/types/admin";
import { formatAgo, formatDateTime, formatSize } from "../format";
import { SettingsCard, SettingsLoading, SettingsPage, SettingsSection, StatusBadge } from "../SettingsUi";
import { AddUserDialog, OneTimePasswordDialog, ReauthDialog } from "./AdminDialogs";

/** Log actions (as the server writes them) with a text of their own; others are shown as they come. */
const ACTIONS = {
  add_user: "addUser",
  reset_password: "resetPassword",
  disable_user: "disableUser",
  enable_user: "enableUser",
  delete_user: "deleteUser",
} as const;

/**
 * Administration → Users: the mail server's users (through the server's user
 * directory), adding them with a one-time password, resetting a password,
 * disabling and enabling, and the administrators' log. Administrators cannot
 * act on themselves or each other here (the command line can).
 */
export function UsersSettings() {
  const t = useTranslations("settings.admin");
  const tc = useTranslations("common");
  const me = useAuthStore((s) => s.accounts.find((a) => a.id === s.activeAccountId)?.email ?? "").toLowerCase();
  const setSettingsTab = useUiStore((s) => s.setSettingsTab);
  const users = useAdminUsers();
  const log = useAdminLog();
  const { data: mfa } = useMfaStatus();
  const add = useAddUser();
  const reset = useResetPassword();
  const setDisabled = useSetUserDisabled();
  const [adding, setAdding] = useState(false);
  const [oneTime, setOneTime] = useState<OneTimePassword | null>(null);
  const [busyLogin, setBusyLogin] = useState<string | null>(null);

  async function addUser(login: string) {
    const otp = await add.mutateAsync(login);
    setAdding(false);
    setOneTime(otp);
  }

  async function resetPassword(u: AdminUser) {
    if (!window.confirm(t("confirmReset", { login: u.login }))) return;
    setBusyLogin(u.login);
    try {
      setOneTime(await reset.mutateAsync(u.login));
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusyLogin(null);
    }
  }

  async function toggleDisabled(u: AdminUser) {
    const disable = !u.disabled;
    if (!window.confirm(t(disable ? "confirmDisable" : "confirmEnable", { login: u.login }))) return;
    setBusyLogin(u.login);
    try {
      await setDisabled.mutateAsync({ login: u.login, disabled: disable });
      toast.success(t(disable ? "disabledToast" : "enabledToast", { login: u.login }));
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusyLogin(null);
    }
  }

  const actionLabel = (action: string) =>
    action in ACTIONS ? t(`actions.${ACTIONS[action as keyof typeof ACTIONS]}`) : action;

  // RAVE_ADMIN_REQUIRE_2FA: the server answers nothing until the
  // administrator has an authenticator app or a passkey.
  const twoStepRequired = [users.error, log.error].some(
    (e) => e instanceof ApiRequestError && e.code === "ADMIN_2FA_REQUIRED",
  );
  if (twoStepRequired) {
    return (
      <SettingsPage title={t("title")} description={t("description")}>
        <div role="alert" className="flex flex-wrap items-start gap-3 rounded-lg border border-destructive/30 bg-destructive/10 p-4">
          <ShieldX className="mt-0.5 size-4 shrink-0 text-destructive" />
          <div className="min-w-48 flex-1 text-sm">
            <div className="font-medium">{t("twoStepRequiredTitle")}</div>
            <p className="mt-0.5 text-xs text-muted-foreground">{t("twoStepRequiredDescription")}</p>
          </div>
          <Button variant="outline" size="sm" onClick={() => setSettingsTab("security")}>
            {t("twoStepRequiredOpen")}
          </Button>
        </div>
      </SettingsPage>
    );
  }

  return (
    <SettingsPage title={t("title")} description={t("description")}>
      {mfa && !mfa.totp_enabled && mfa.passkey_count === 0 && (
        <div role="status" className="flex flex-wrap items-start gap-3 rounded-lg border border-amber-500/30 bg-amber-500/10 p-4">
          <ShieldAlert className="mt-0.5 size-4 shrink-0 text-amber-700 dark:text-amber-400" />
          <div className="min-w-48 flex-1 text-sm">
            <div className="font-medium">{t("twoStepTitle")}</div>
            <p className="mt-0.5 text-xs text-muted-foreground">{t("twoStepDescription")}</p>
          </div>
          <Button variant="outline" size="sm" onClick={() => setSettingsTab("security")}>
            {t("twoStepSetUp")}
          </Button>
        </div>
      )}

      <SettingsSection
        id="setting-admin-users"
        title={t("users")}
        card={false}
        actions={
          <Button size="sm" onClick={() => setAdding(true)}>
            <UserPlus className="size-3.5" />
            {t("addUser")}
          </Button>
        }
      >
        {users.isLoading ? (
          <SettingsLoading label={tc("loading")} />
        ) : users.error ? (
          <SettingsCard className="p-4">
            <p className="text-sm text-destructive">{errorMessage(users.error)}</p>
            <Button variant="outline" size="sm" className="mt-3" onClick={() => void users.refetch()}>
              {tc("retry")}
            </Button>
          </SettingsCard>
        ) : (
          <SettingsCard className="overflow-x-auto">
            <table className="w-full min-w-[40rem] text-sm">
              <thead className="text-left text-xs text-muted-foreground">
                <tr>
                  <th className="p-3 font-medium">{t("login")}</th>
                  <th className="p-3 font-medium">{t("created")}</th>
                  <th className="p-3 font-medium">{t("lastSignIn")}</th>
                  <th className="p-3 font-medium">{t("data")}</th>
                  <th className="p-3 font-medium">{t("twoStep")}</th>
                  <th className="p-3 font-medium">
                    <span className="sr-only">{t("actionsHeading")}</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {(users.data ?? []).map((u) => {
                  const protectedUser = u.isAdmin || u.login === me;
                  const busy = busyLogin === u.login;
                  return (
                    <tr key={u.login} className="align-top">
                      <td className="p-3">
                        <div className="font-medium break-all">{u.login}</div>
                        <div className="mt-1 flex flex-wrap gap-1">
                          {u.isAdmin && <StatusBadge tone="ok">{t("admin")}</StatusBadge>}
                          {u.disabled && <StatusBadge tone="error">{t("disabled")}</StatusBadge>}
                          {u.mustChangePassword && <StatusBadge tone="warn">{t("mustChange")}</StatusBadge>}
                        </div>
                      </td>
                      <td className="p-3 text-xs text-muted-foreground">
                        {u.createdAt ? formatDateTime(u.createdAt) : "—"}
                        {u.createdBy && <div>{t("createdBy", { admin: u.createdBy })}</div>}
                      </td>
                      <td className="p-3 text-xs text-muted-foreground">{u.lastLoginAt ? formatAgo(u.lastLoginAt) : t("never")}</td>
                      <td className="p-3 text-xs text-muted-foreground">{u.dataBytes != null ? formatSize(u.dataBytes) : "—"}</td>
                      <td className="p-3 text-xs">
                        {u.totp == null ? "—" : u.totp ? <StatusBadge tone="ok">{tc("on")}</StatusBadge> : <StatusBadge tone="muted">{tc("off")}</StatusBadge>}
                      </td>
                      <td className="p-3">
                        {protectedUser ? (
                          <span className="text-xs text-muted-foreground">{u.login === me ? t("you") : ""}</span>
                        ) : (
                          <div className="flex flex-wrap justify-end gap-1.5">
                            {busy && <Loader2 className="size-4 animate-spin self-center text-muted-foreground" />}
                            <Button variant="outline" size="sm" disabled={busy} onClick={() => resetPassword(u)}>
                              {t("resetPassword")}
                            </Button>
                            <Button
                              variant={u.disabled ? "outline" : "destructive"}
                              size="sm"
                              disabled={busy}
                              onClick={() => toggleDisabled(u)}
                            >
                              {u.disabled ? t("enable") : t("disable")}
                            </Button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </SettingsCard>
        )}
      </SettingsSection>

      <SettingsSection id="setting-admin-log" title={t("log")} description={t("logDescription")}>
        {log.isLoading ? (
          <SettingsLoading label={tc("loading")} />
        ) : (log.data ?? []).length === 0 ? (
          <p className="p-4 text-sm text-muted-foreground">{log.error ? errorMessage(log.error) : t("logEmpty")}</p>
        ) : (
          (log.data ?? []).map((e) => (
            <div key={e.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 px-4 py-2.5 text-sm">
              <span className="w-36 shrink-0 text-xs text-muted-foreground">{formatDateTime(e.at)}</span>
              <span className="min-w-0 flex-1">
                <span className="font-medium">{actionLabel(e.action)}</span>
                {e.target && <span className="break-all"> · {e.target}</span>}
              </span>
              <span className="text-xs text-muted-foreground">{t("by", { admin: e.admin })}</span>
            </div>
          ))
        )}
      </SettingsSection>

      {adding && <AddUserDialog onAdd={addUser} onClose={() => setAdding(false)} />}
      {oneTime && <OneTimePasswordDialog otp={oneTime} onClose={() => setOneTime(null)} />}
      <ReauthDialog />
    </SettingsPage>
  );
}
