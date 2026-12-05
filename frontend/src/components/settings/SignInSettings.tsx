"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { LogOut, Plus } from "lucide-react";
import { apiPost } from "@/lib/api";
import { useAuthStore } from "@/stores/useAuthStore";
import { AddAccountModal } from "@/components/accounts/AddAccountModal";
import { Button } from "@/components/ui/button";
import { pushEndpointHeader, unsubscribeThisBrowser } from "@/lib/pushSignOut";
import { useTranslations } from "@/lib/i18n";
import { SettingsPage, SettingsRow, SettingsSection, StatusBadge } from "./SettingsUi";

/**
 * Settings → Sign-in: the mailboxes signed in to Rave in this browser, signing
 * in to another and signing out (used rarely, so kept here rather than in the
 * side rail; with several, the folder sidebar also shows a switcher). Other
 * accounts whose mail comes here are under Accounts.
 */
export function SignInSettings() {
  const accounts = useAuthStore((s) => s.accounts);
  const activeAccountId = useAuthStore((s) => s.activeAccountId);
  const setAccounts = useAuthStore((s) => s.setAccounts);
  const queryClient = useQueryClient();
  const router = useRouter();
  const [showAdd, setShowAdd] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const t = useTranslations("settings.account");

  const signOut = async () => {
    setSigningOut(true);
    try {
      await apiPost("/auth/logout", {}, await pushEndpointHeader());
      await unsubscribeThisBrowser();
    } catch {
      // Even if the call fails, go to the login page.
    }
    setAccounts([]);
    queryClient.clear();
    router.push("/");
  };

  return (
    <SettingsPage title={t("title")} description={t("description")}>
      <SettingsSection id="setting-accounts" title={t("accounts")}>
        {accounts.map((a) => (
          <div key={a.id} className="flex items-center gap-3 p-4">
            <div className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-sm font-medium">
              {a.email.charAt(0).toUpperCase()}
            </div>
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-medium">{a.email}</div>
              <div className="truncate text-xs text-muted-foreground">{a.imapHost}</div>
            </div>
            {a.id === activeAccountId && <StatusBadge tone="ok">{t("active")}</StatusBadge>}
          </div>
        ))}
        <div className="p-4">
          <Button variant="outline" size="sm" onClick={() => setShowAdd(true)}>
            <Plus className="size-4" /> {t("addAccount")}
          </Button>
        </div>
      </SettingsSection>

      <SettingsSection title={t("session")}>
        <SettingsRow
          id="setting-sign-out"
          label={t("signOut")}
          description={
            accounts.length > 1
              ? t("signOutAllDescription")
              : t("signOutDescription")
          }
        >
          <Button variant="outline" size="sm" onClick={signOut} disabled={signingOut}>
            <LogOut className="size-4" /> {accounts.length > 1 ? t("signOutAll") : t("signOut")}
          </Button>
        </SettingsRow>
      </SettingsSection>

      <AddAccountModal open={showAdd} onClose={() => setShowAdd(false)} />
    </SettingsPage>
  );
}
