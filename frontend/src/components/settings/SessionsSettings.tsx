"use client";

import { Bell, Laptop, LogOut, Smartphone, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  usePushDevices,
  useRemovePushDevice,
  useRevokeOtherSessions,
  useRevokeSession,
  useSessions,
  type PushDevice,
  type SessionInfo,
} from "@/hooks/useSessions";
import { describePushService, describeUserAgent, isMobileUserAgent } from "@/lib/userAgent";
import { formatAgo, formatDateTime } from "./format";
import { SettingsLoading, SettingsSection, StatusBadge } from "./SettingsUi";

/** Settings → Security → Sessions and devices. */
export function SessionsSettings() {
  const sessions = useSessions();
  const revoke = useRevokeSession();
  const revokeOthers = useRevokeOtherSessions();
  const devices = usePushDevices();
  const removeDevice = useRemovePushDevice();

  const list = sessions.data ?? [];
  const others = list.filter((s) => !s.current).length;

  const signOut = (s: SessionInfo) => {
    if (!window.confirm(`Sign out ${describeUserAgent(s.user_agent)}? It has to sign in again to be used.`)) return;
    revoke.mutate(s.id, {
      onSuccess: () => toast.success("Signed out"),
      onError: (e) => toast.error(`Could not sign out: ${e.message}`),
    });
  };

  const signOutOthers = () => {
    if (!window.confirm("Sign out everywhere except on this device?")) return;
    revokeOthers.mutate(undefined, {
      onSuccess: (r) => toast.success(r.signed_out === 1 ? "1 session signed out" : `${r.signed_out} sessions signed out`),
      onError: (e) => toast.error(`Could not sign out: ${e.message}`),
    });
  };

  const remove = (d: PushDevice) => {
    if (!window.confirm("Stop push notifications to this device? It can turn them on again under Notifications.")) return;
    removeDevice.mutate(d.id, {
      onSuccess: () => toast.success("Device removed"),
      onError: (e) => toast.error(`Could not remove: ${e.message}`),
    });
  };

  return (
    <>
      <SettingsSection
        id="setting-sessions"
        title="Sessions"
        description="Browsers and apps signed in to this mailbox in Rave. Signing one out ends it at once."
        actions={
          others > 0 && (
            <Button variant="outline" size="sm" onClick={signOutOthers} disabled={revokeOthers.isPending}>
              <LogOut className="size-4" />
              Sign out all other sessions
            </Button>
          )
        }
      >
        {sessions.isLoading && (
          <div className="p-4">
            <SettingsLoading label="Loading sessions..." />
          </div>
        )}
        {sessions.isError && <p className="p-4 text-sm text-destructive">Could not load the sessions.</p>}
        {list.map((s) => {
          const Icon = isMobileUserAgent(s.user_agent) ? Smartphone : Laptop;
          return (
            <div key={s.id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center" data-testid="session-row">
              <div className="flex min-w-0 flex-1 items-start gap-3">
                <div className="mt-0.5 rounded-md bg-muted p-1.5 text-muted-foreground">
                  <Icon className="size-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium" title={s.user_agent || undefined}>
                      {describeUserAgent(s.user_agent)}
                    </span>
                    {s.current && <StatusBadge tone="ok">This device</StatusBadge>}
                  </div>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {[
                      s.ip || null,
                      s.created_at ? `Signed in ${formatDateTime(s.created_at)}` : null,
                      s.current ? "Active now" : `Last active ${formatAgo(s.last_active).toLowerCase()}`,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                </div>
              </div>
              {!s.current && (
                <Button
                  variant="outline"
                  size="sm"
                  className="self-start sm:self-center"
                  onClick={() => signOut(s)}
                  disabled={revoke.isPending && revoke.variables === s.id}
                >
                  Sign out
                </Button>
              )}
            </div>
          );
        })}
      </SettingsSection>

      <SettingsSection
        id="setting-push-devices"
        title="Push devices"
        description="Devices that get notifications of new mail, also while Rave is closed."
      >
        {devices.isLoading && (
          <div className="p-4">
            <SettingsLoading label="Loading devices..." />
          </div>
        )}
        {devices.data?.length === 0 && (
          <p className="p-4 text-sm text-muted-foreground">No devices. Turn on notifications on a device to add it.</p>
        )}
        {devices.data?.map((d) => (
          <div key={d.id} className="flex items-center gap-3 p-4" data-testid="push-device-row">
            <div className="rounded-md bg-muted p-1.5 text-muted-foreground">
              <Bell className="size-4" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-medium">{describePushService(d.service)}</span>
                {d.current && <StatusBadge tone="ok">This device</StatusBadge>}
              </div>
              <p className="mt-0.5 text-xs text-muted-foreground">Added {formatDateTime(d.created_at)}</p>
            </div>
            <button
              type="button"
              onClick={() => remove(d)}
              className="rounded-md p-1.5 text-muted-foreground hover:bg-accent hover:text-destructive"
              aria-label={`Remove ${describePushService(d.service)}`}
              title="Remove"
            >
              <Trash2 className="size-4" />
            </button>
          </div>
        ))}
      </SettingsSection>
    </>
  );
}
