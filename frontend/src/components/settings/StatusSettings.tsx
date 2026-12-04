"use client";

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ExternalLink, RefreshCw, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useQuota } from "@/hooks/useQuota";
import { useRebuildSearchIndex, useServerStatus, type ServerStatus } from "@/hooks/useStatus";
import { clearLocalCache } from "@/lib/clearLocalCache";
import { cn } from "@/lib/utils";
import { formatAgo, formatDateTime, formatSize } from "./format";
import { SettingsLoading, SettingsPage, SettingsRow, SettingsSection, StatusBadge } from "./SettingsUi";

export const RELEASES_URL = "https://github.com/henrikekblad/rave/releases";

const IDLE_LABEL: Record<ServerStatus["sync"]["idle"], { text: string; tone: "ok" | "warn" | "error" | "muted" }> = {
  connected: { text: "Connected", tone: "ok" },
  connecting: { text: "Connecting", tone: "warn" },
  error: { text: "Reconnecting", tone: "error" },
  off: { text: "Not connected", tone: "muted" },
};

function backgroundText(b: ServerStatus["background"]): { text: string; tone: "ok" | "warn" | "muted"; detail: string } {
  if (!b.enabled) return { text: "Off", tone: "muted", detail: "Not enabled on this server (BACKGROUND_WATCH)." };
  if (!b.remembered)
    return { text: "Not set up", tone: "muted", detail: "Starts when Rave is opened; mail is only watched while a window is open." };
  if (b.watching)
    return { text: "Watching", tone: "ok", detail: "New mail is noticed without an open window (for push, vacation replies and snoozes)." };
  return { text: "Standing by", tone: "muted", detail: "Nothing needs watching without a window (no push devices, vacation reply or snoozes)." };
}

/** Settings → Account → Status: sync, storage and version. */
export function StatusSettings() {
  const { data: status, isLoading, isError } = useServerStatus();
  const quota = useQuota();
  const rebuild = useRebuildSearchIndex();
  const queryClient = useQueryClient();
  const [clearing, setClearing] = useState(false);

  const startRebuild = () => {
    if (!window.confirm("Rebuild the search index? Search may miss messages until it is done (usually a minute or two).")) return;
    rebuild.mutate(undefined, {
      onSuccess: () => toast.success("Rebuilding the search index"),
      onError: (e) => toast.error(`Could not rebuild: ${e.message}`),
    });
  };

  const clearCache = async () => {
    if (!window.confirm("Clear what this browser keeps of Rave and reload? You stay signed in; mail is fetched again.")) return;
    setClearing(true);
    // Empty the in-memory cache first, so it is not written back on the way out.
    queryClient.clear();
    await clearLocalCache();
    window.location.reload();
  };

  if (isLoading) return <SettingsLoading label="Loading status..." />;

  const sync = status?.sync;
  const idle = sync ? IDLE_LABEL[sync.idle] : null;
  const bg = status ? backgroundText(status.background) : null;
  const rebuilding = status?.storage.rebuild_progress != null;
  const usage = quota.data?.usage_bytes;
  const limit = quota.data?.limit_bytes;

  return (
    <SettingsPage title="Status" description="How Rave is connected to your mailbox, what it stores, and which version runs.">
      {isError && <p className="text-sm text-destructive">Could not load the status from the server.</p>}

      {status && sync && idle && bg && (
        <SettingsSection id="setting-sync-status" title="Sync">
          <SettingsRow
            label="Live connection"
            description={
              sync.idle === "connected" && sync.idle_since
                ? `Push from the mail server (IMAP IDLE) since ${formatDateTime(sync.idle_since)}`
                : sync.idle === "error"
                  ? `Last attempt failed${sync.idle_error ? `: ${sync.idle_error}` : ""}`
                  : "Kept open while Rave is open, or by the background watch"
            }
          >
            <StatusBadge tone={idle.tone}>{idle.text}</StatusBadge>
          </SettingsRow>
          <SettingsRow
            label="Last sync"
            description={
              sync.last_error && sync.last_error_at
                ? `Last attempt failed ${formatAgo(sync.last_error_at).toLowerCase()}: ${sync.last_error}`
                : sync.worker_running
                  ? "Syncing runs while Rave is open or mail is watched"
                  : "No sync running now"
            }
          >
            <span className="text-sm">{sync.last_sync ? formatAgo(sync.last_sync) : "Not since the server started"}</span>
          </SettingsRow>
          <SettingsRow label="Background watch" description={bg.detail}>
            <StatusBadge tone={bg.tone}>{bg.text}</StatusBadge>
          </SettingsRow>
          <SettingsRow
            label="Push notifications"
            description={
              !status.push.available
                ? "Web Push is not available on this server"
                : status.push.last_sent
                  ? `Last sent ${formatAgo(status.push.last_sent).toLowerCase()}`
                  : "None sent since the server started"
            }
          >
            <span className="text-sm">
              {status.push.devices === 1 ? "1 device" : `${status.push.devices} devices`}
            </span>
          </SettingsRow>
        </SettingsSection>
      )}

      <SettingsSection id="setting-storage" title="Storage">
        <SettingsRow label="Mailbox" description="Space used on the mail server">
          <span className="text-sm">
            {quota.isLoading
              ? "Checking..."
              : usage == null
                ? "Unknown"
                : limit
                  ? `${formatSize(usage)} of ${formatSize(limit)}`
                  : formatSize(usage)}
          </span>
        </SettingsRow>
        {status && (
          <>
            <SettingsRow
              label="Cache on the server"
              description={`${status.storage.messages_cached.toLocaleString()} messages, ${status.storage.bodies_cached.toLocaleString()} with their text`}
            >
              <span className="text-sm">{formatSize(status.storage.database_bytes)}</span>
            </SettingsRow>
            <SettingsRow
              id="setting-rebuild-index"
              label="Search index"
              description={
                rebuilding
                  ? `Rebuilding: ${status.storage.rebuild_progress?.toLocaleString()} messages indexed so far`
                  : `${formatSize(status.storage.search_index_bytes)}, ${status.storage.indexed.toLocaleString()} messages. Rebuilding indexes the cached messages again, e.g. when search misses mail.`
              }
            >
              <Button variant="outline" size="sm" onClick={startRebuild} disabled={rebuilding || rebuild.isPending}>
                <RefreshCw className={cn("size-4", rebuilding && "animate-spin")} />
                {rebuilding ? "Rebuilding..." : "Rebuild search index"}
              </Button>
            </SettingsRow>
          </>
        )}
        <SettingsRow
          id="setting-clear-cache"
          label="This browser"
          description="Mail and settings kept in this browser for a fast start. Clearing it fetches everything again."
        >
          <Button variant="outline" size="sm" onClick={clearCache} disabled={clearing}>
            <Trash2 className="size-4" />
            Clear local cache
          </Button>
        </SettingsRow>
      </SettingsSection>

      <SettingsSection id="setting-version" title="Version">
        <SettingsRow label="Rave" description="The server">
          <span className="font-mono text-sm">{status?.version ?? "Unknown"}</span>
        </SettingsRow>
        <SettingsRow
          label="Web app"
          description={process.env.NEXT_PUBLIC_BUILD_TIME ? `Built ${formatDateTime(Date.parse(process.env.NEXT_PUBLIC_BUILD_TIME) / 1000)}` : undefined}
        >
          <span className="font-mono text-sm">{process.env.NEXT_PUBLIC_APP_VERSION ?? "Unknown"}</span>
        </SettingsRow>
        <SettingsRow label="Release notes" description="What changed in each version">
          <a
            href={RELEASES_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-sm font-medium text-primary underline-offset-4 hover:underline"
          >
            Open on GitHub
            <ExternalLink className="size-3.5" />
          </a>
        </SettingsRow>
      </SettingsSection>
    </SettingsPage>
  );
}
