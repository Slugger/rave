"use client";

import { useCallback } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiDelete, apiGet, apiPost, apiPut } from "@/lib/api";
import { useUiStore } from "@/stores/useUiStore";

export interface SavedSearch {
  id: number;
  name: string;
  query: string;
}

const KEY = ["saved-searches"];

/** Searches kept under a name in the folder list (stored on the server). */
export function useSavedSearches() {
  return useQuery({ queryKey: KEY, queryFn: () => apiGet<SavedSearch[]>("/search/saved"), staleTime: 60_000 });
}

export function useSaveSearch() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (s: { name?: string; query: string }) => apiPost<SavedSearch[]>("/search/saved", s),
    onSuccess: (list) => queryClient.setQueryData(KEY, list),
  });
}

export function useUpdateSavedSearch() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: { id: number; name?: string; query?: string }) =>
      apiPut<SavedSearch[]>(`/search/saved/${id}`, body),
    onSuccess: (list) => queryClient.setQueryData(KEY, list),
  });
}

export function useDeleteSavedSearch() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => apiDelete<SavedSearch[]>(`/search/saved/${id}`),
    onMutate: (id) =>
      queryClient.setQueryData<SavedSearch[]>(KEY, (old) => (old ?? []).filter((s) => s.id !== id)),
    onSuccess: (list) => queryClient.setQueryData(KEY, list),
  });
}

/** Run a saved search: the search field shows it and the list shows its results. */
export function useRunSavedSearch() {
  return useCallback((query: string) => {
    const ui = useUiStore.getState();
    ui.setActiveTag(null);
    ui.setSearchQuery(query);
    ui.setSearchActive(true);
    ui.setMobileSearchOpen(true);
    ui.setMobilePanelView("list");
  }, []);
}
