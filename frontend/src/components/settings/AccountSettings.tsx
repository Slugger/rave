"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { Keyboard, LogOut, Plus } from "lucide-react";
import { apiPost } from "@/lib/api";
import { useAuthStore } from "@/stores/useAuthStore";
import { AddAccountModal } from "@/components/accounts/AddAccountModal";
import { Button } from "@/components/ui/button";
import { pushEndpointHeader, unsubscribeThisBrowser } from "@/lib/pushSignOut";
import { useUiStore } from "@/stores/useUiStore";
import { SettingsPage, SettingsRow, SettingsSection, StatusBadge } from "./SettingsUi";

/**
 * Accounts and sign-out: things used rarely, kept here
 * instead of permanently in the side rail. With several accounts the folder
 * sidebar also shows the account switcher.
 */
export function AccountSettings() {
  const accounts = useAuthStore((s) => s.accounts);
  const activeAccountId = useAuthStore((s) => s.activeAccountId);
  const setAccounts = useAuthStore((s) => s.setAccounts);
  const queryClient = useQueryClient();
  const router = useRouter();
  const [showAdd, setShowAdd] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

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
    <SettingsPage title="Account" description="The mail accounts signed in here, and signing out.">
      <SettingsSection id="setting-accounts" title="Mail accounts">
        {accounts.map((a) => (
          <div key={a.id} className="flex items-center gap-3 p-4">
            <div className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-sm font-medium">
              {a.email.charAt(0).toUpperCase()}
            </div>
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-medium">{a.email}</div>
              <div className="truncate text-xs text-muted-foreground">{a.imapHost}</div>
            </div>
            {a.id === activeAccountId && <StatusBadge tone="ok">Active</StatusBadge>}
          </div>
        ))}
        <div className="p-4">
          <Button variant="outline" size="sm" onClick={() => setShowAdd(true)}>
            <Plus className="size-4" /> Add account
          </Button>
        </div>
      </SettingsSection>

      <SettingsSection title="Session">
        <SettingsRow
          id="setting-sign-out"
          label="Sign out"
          description={
            accounts.length > 1
              ? "Signs out every account in this browser. Other devices are under Security › Sessions."
              : "Signs out in this browser. Other devices are under Security › Sessions."
          }
        >
          <Button variant="outline" size="sm" onClick={signOut} disabled={signingOut}>
            <LogOut className="size-4" /> {accounts.length > 1 ? "Sign out all accounts" : "Sign out"}
          </Button>
        </SettingsRow>
        <SettingsRow id="setting-shortcuts" label="Keyboard shortcuts" description="Also shown with the ? key.">
          <Button variant="outline" size="sm" onClick={() => useUiStore.getState().setShortcutsOpen(true)}>
            <Keyboard className="size-4" /> Show
          </Button>
        </SettingsRow>
      </SettingsSection>

      <AddAccountModal open={showAdd} onClose={() => setShowAdd(false)} />
    </SettingsPage>
  );
}
