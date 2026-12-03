"use client";

import { useCallback } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiGet, apiPost } from "@/lib/api";
import { normalizeSearchQuery } from "@/lib/search-parser";

const KEY = ["recent-searches"];

/** The latest searches (newest first), kept on the server for every device. */
export function useRecentSearches() {
  return useQuery({
    queryKey: KEY,
    queryFn: () => apiGet<string[]>("/search/recent"),
    staleTime: 60_000,
  });
}

export function useRememberSearch() {
  const queryClient = useQueryClient();
  const mutation = useMutation({
    mutationFn: (query: string) => apiPost<string[]>("/search/recent", { query }),
    onSuccess: (list) => queryClient.setQueryData(KEY, list),
  });
  const { mutate } = mutation;
  return useCallback(
    (query: string) => {
      const q = normalizeSearchQuery(query);
      if (!q) return;
      if (queryClient.getQueryData<string[]>(KEY)?.[0] === q) return;
      mutate(q);
    },
    [queryClient, mutate],
  );
}

/** Forget one search, or all of them when `query` is undefined. */
export function useForgetSearch() {
  const queryClient = useQueryClient();
  const mutation = useMutation({
    mutationFn: (query?: string) =>
      apiPost<string[]>("/search/recent/remove", query === undefined ? {} : { query }),
    onMutate: (query?: string) => {
      queryClient.setQueryData<string[]>(KEY, (old) =>
        query === undefined ? [] : (old ?? []).filter((q) => q !== query),
      );
    },
    onSuccess: (list) => queryClient.setQueryData(KEY, list),
  });
  const { mutate } = mutation;
  return useCallback((query?: string) => mutate(query), [mutate]);
}
