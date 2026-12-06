"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiDelete, apiGet, apiPost } from "@/lib/api";
import { pushEndpointHeader } from "@/lib/pushSignOut";
import { useAuthStore } from "@/stores/useAuthStore";

export interface SessionInfo {
  /** Opaque id (not the session token). */
  id: string;
  user_agent: string;
  ip: string;
  /** Unix seconds; null when not known. */
  created_at: number | null;
  last_active: number;
  current: boolean;
}

export interface PushDevice {
  id: string;
  /** Host of the push service; "app" for a device running the Android app. */
  service: string;
  created_at: number;
  current: boolean;
  /** The app device's name ("Pixel 8"). */
  name?: string;
  platform?: string;
}

/** Where this mailbox is signed in (Settings → Security). */
export function useSessions() {
  const account = useAuthStore((s) => s.activeAccountId);
  return useQuery({
    queryKey: ["sessions", account],
    queryFn: () => apiGet<{ sessions: SessionInfo[] }>("/auth/sessions").then((r) => r.sessions),
    enabled: !!account,
  });
}

export function useRevokeSession() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiDelete(`/auth/sessions/${encodeURIComponent(id)}`),
    onSettled: () => qc.invalidateQueries({ queryKey: ["sessions"] }),
  });
}

export function useRevokeOtherSessions() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => apiPost<{ signed_out: number }>("/auth/sessions/sign-out-others", {}),
    onSettled: () => qc.invalidateQueries({ queryKey: ["sessions"] }),
  });
}

/** Devices that get push notifications. */
export function usePushDevices() {
  const account = useAuthStore((s) => s.activeAccountId);
  return useQuery({
    queryKey: ["push-devices", account],
    queryFn: async () =>
      apiGet<{ devices: PushDevice[] }>("/push/devices", undefined, await pushEndpointHeader()).then((r) => r.devices),
    enabled: !!account,
  });
}

export function useRemovePushDevice() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiDelete(`/push/devices/${encodeURIComponent(id)}`),
    onSettled: () => qc.invalidateQueries({ queryKey: ["push-devices"] }),
  });
}
