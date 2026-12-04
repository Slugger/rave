"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiGet, apiPost } from "@/lib/api";
import { useAuthStore } from "@/stores/useAuthStore";

/** GET /api/status (backend routes/status.rs). Times are Unix seconds. */
export interface ServerStatus {
  version: string;
  sync: {
    idle: "connected" | "connecting" | "error" | "off";
    idle_since: number | null;
    idle_error: string | null;
    worker_running: boolean;
    last_sync: number | null;
    last_error: string | null;
    last_error_at: number | null;
  };
  background: {
    enabled: boolean;
    remembered: boolean;
    watching: boolean;
    last_client: number | null;
  };
  push: {
    available: boolean;
    devices: number;
    last_sent: number | null;
  };
  storage: {
    database_bytes: number;
    search_index_bytes: number;
    messages_cached: number;
    bodies_cached: number;
    indexed: number;
    rebuild_progress: number | null;
  };
  /** Other accounts mail is fetched from; null when the server has the feature off. */
  other_accounts?: {
    id: number;
    name: string;
    enabled: boolean;
    last_ok_at: number | null;
    last_error: string | null;
    last_error_code: string | null;
    last_error_at: number | null;
    fetched_today: number;
    not_delivered: number;
    last_not_delivered: string | null;
  }[] | null;
  /** Attachment text (Tika) and whether search still asks the mail server. */
  search?: {
    tika: "off" | "connected" | "unreachable";
    /** null when Tika is off. */
    attachments: {
      messages: number;
      done: number;
      failed: number;
      retrying: number;
      attachments: number;
    } | null;
    server_search: "auto" | "always" | "off";
    index_complete: boolean;
  };
}

export function useServerStatus() {
  const account = useAuthStore((s) => s.activeAccountId);
  return useQuery({
    queryKey: ["server-status", account],
    queryFn: () => apiGet<ServerStatus>("/status"),
    enabled: !!account,
    // Faster while the search index is being rebuilt.
    refetchInterval: (q) => (q.state.data?.storage.rebuild_progress != null ? 2000 : 30_000),
  });
}

export function useRebuildSearchIndex() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => apiPost<{ status: string }>("/search/rebuild", {}),
    onSettled: () => qc.invalidateQueries({ queryKey: ["server-status"] }),
  });
}
