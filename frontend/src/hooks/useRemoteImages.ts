"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiGet, apiPost, apiPut } from "@/lib/api";
import type { RemoteImagesSettings } from "@/types/generated/RemoteImagesSettings";
import type { UpdateRemoteImages } from "@/types/generated/UpdateRemoteImages";

const KEY = ["remote-images"];

/** Settings → Reading → Remote images: the choice and the allow list. */
export function useRemoteImageSettings() {
  return useQuery({
    queryKey: KEY,
    queryFn: () => apiGet<RemoteImagesSettings>("/settings/remote-images"),
  });
}

/** The opened messages ask the server again (their images may show now, or not). */
function refresh(queryClient: ReturnType<typeof useQueryClient>, settings: RemoteImagesSettings) {
  queryClient.setQueryData(KEY, settings);
  void queryClient.invalidateQueries({ queryKey: ["message"] });
}

export function useUpdateRemoteImages() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: UpdateRemoteImages) => apiPut<RemoteImagesSettings>("/settings/remote-images", data),
    onSuccess: (settings) => refresh(queryClient, settings),
  });
}

/** "Always show images from this sender": an address or `@domain` onto the allow list. */
export function useAllowImagesFrom() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (entry: string) => apiPost<RemoteImagesSettings>("/settings/remote-images/senders", { entry }),
    onSuccess: (settings) => refresh(queryClient, settings),
  });
}
