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
    <div className="max-w-2xl space-y-6">
      <div>
        <h2 className="text-lg font-semibold">Account</h2>
        <p className="mt-1 text-sm text-muted-foreground">Signed-in mail accounts.</p>
      </div>

      <div className="rounded-lg border border-border divide-y divide-border">
        {accounts.map((a) => (
          <div key={a.id} className="flex items-center gap-3 p-4">
            <div className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-sm font-medium">
              {a.email.charAt(0).toUpperCase()}
            </div>
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-medium">{a.email}</div>
              <div className="truncate text-xs text-muted-foreground">{a.imapHost}</div>
            </div>
            {a.id === activeAccountId && <span className="text-xs text-primary">Active</span>}
          </div>
        ))}
        <div className="flex flex-wrap gap-2 p-4">
          <Button variant="outline" size="sm" onClick={() => setShowAdd(true)}>
            <Plus className="size-4" /> Add account
          </Button>
          <Button variant="outline" size="sm" onClick={signOut} disabled={signingOut}>
            <LogOut className="size-4" /> {accounts.length > 1 ? "Sign out all accounts" : "Sign out"}
          </Button>
        </div>
      </div>

      <AddAccountModal open={showAdd} onClose={() => setShowAdd(false)} />
    </div>
  );
}
