"use client";

import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { apiGet, apiPut } from "@/lib/api";

export interface NotificationPreferences {
  enabled: boolean;
  sound: boolean;
  folders: string[];
  updated_at: string;
  /** Chat messages notify (Settings → Chat); apart from mail's `enabled`. */
  chat_enabled?: boolean;
  /** Networks whose chats do not notify (`matrix`: rooms not bridged). */
  chat_muted_networks?: string[];
  /** Network logins whose chats do not notify: `<network>:<login id>`, lower case. */
  chat_muted_logins?: string[];
}

interface UpdateNotificationPreferences {
  enabled?: boolean;
  sound?: boolean;
  folders?: string[];
  chat_enabled?: boolean;
  chat_muted_networks?: string[];
  chat_muted_logins?: string[];
}

export function useNotificationPreferences() {
  return useQuery({
    queryKey: ["notification-preferences"],
    queryFn: () => apiGet<NotificationPreferences>("/settings/notifications"),
  });
}

export function useUpdateNotificationPreferences() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: UpdateNotificationPreferences) =>
      apiPut<NotificationPreferences>(
        "/settings/notifications",
        data as Record<string, unknown>,
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["notification-preferences"] });
    },
  });
}
