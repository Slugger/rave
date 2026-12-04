"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiDelete, apiGet, apiPost, apiPut } from "@/lib/api";

export interface Template {
  id: number;
  name: string;
  /** Empty when the template leaves the subject alone. */
  subject: string;
  body_html: string;
}

const KEY = ["templates"];

/** Canned replies inserted from the compose editor (stored on the server). */
export function useTemplates(enabled = true) {
  return useQuery({ queryKey: KEY, queryFn: () => apiGet<Template[]>("/templates"), staleTime: 60_000, enabled });
}

export function useCreateTemplate() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (t: { name: string; subject?: string; body_html: string }) => apiPost<Template[]>("/templates", t),
    onSuccess: (list) => queryClient.setQueryData(KEY, list),
  });
}

export function useUpdateTemplate() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: { id: number; name?: string; subject?: string; body_html?: string }) =>
      apiPut<Template[]>(`/templates/${id}`, body),
    onSuccess: (list) => queryClient.setQueryData(KEY, list),
  });
}

export function useDeleteTemplate() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => apiDelete<Template[]>(`/templates/${id}`),
    onMutate: (id) => queryClient.setQueryData<Template[]>(KEY, (old) => (old ?? []).filter((t) => t.id !== id)),
    onSuccess: (list) => queryClient.setQueryData(KEY, list),
  });
}
