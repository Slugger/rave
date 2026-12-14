"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Dialog } from "radix-ui";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useRemoveBridgeAccount } from "@/hooks/useChat";
import { useClearHistory, type HistoryRoom } from "@/hooks/useChatHistory";
import { apiGet } from "@/lib/api";
import { useTranslations } from "@/lib/i18n";
import type { BridgeLogin } from "@/types/chat";

export type DisconnectTarget = { bridge: string; network: string; login: BridgeLogin };
type Room = HistoryRoom & { matched: boolean };

export function DisconnectDialog({ target, onClose }: { target: DisconnectTarget; onClose: () => void }) {
  const { bridge, network, login } = target;
  const t = useTranslations("chat");
  const settings = useTranslations("settings.chat");
  const logout = useRemoveBridgeAccount(bridge);
  const clear = useClearHistory();
  const [busy, setBusy] = useState(false);
  const [removed, setRemoved] = useState(0);
  const [failed, setFailed] = useState<Room[] | null>(null);
  const [cleanup, setCleanup] = useState(false);
  const [selection, setSelection] = useState<number[] | null>(null);
  const preview = useQuery({
    queryKey: ["chat", "disconnect", bridge, login.id],
    queryFn: () => apiGet<{ rooms: Room[] }>(`/chat/bridges/${encodeURIComponent(bridge)}/logins/${encodeURIComponent(login.id)}/history`),
    enabled: !busy && !failed,
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
  });
  const rooms = failed ?? preview.data?.rooms ?? [];
  const selected = rooms.filter((r) => failed || (cleanup && (selection?.includes(r.history_id) ?? (r.matched && !r.shared))));
  const count = t("selectionCount", { count: selected.length });

  const submit = async () => {
    setBusy(true);
    try {
      if (!failed) {
        try {
          await logout.mutateAsync(login.id);
        } catch (error) {
          toast.error(settings("removeFailed", { error: (error as Error).message }));
          return;
        }
        toast.success(settings("removed"));
      }
      if (selected.length) {
        const remaining = await clear(selected.map((r) => r.history_id));
        if (remaining.length) {
          setRemoved((n) => n + selected.length - remaining.length);
          setFailed(selected.filter((r) => remaining.includes(r.history_id)));
          return;
        }
      }
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog.Root open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/50" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-50 max-h-[90dvh] w-[94vw] max-w-lg -translate-x-1/2 -translate-y-1/2 space-y-3 overflow-y-auto rounded-xl bg-background p-5 text-sm shadow-xl">
          <Dialog.Title className="break-words text-base font-semibold">{network} · {login.name || login.id}</Dialog.Title>
          <Dialog.Description aria-live="polite">
            {failed ? settings("removed") + " · " + t("historyRemovedCount", { count: removed }) + " · " + t("historyFailed", { count: failed.length }) : settings("confirmRemove", { name: login.name || login.id, network })}
          </Dialog.Description>
          {!failed && <>
            <label className="flex gap-2"><input type="radio" name="history" checked={!cleanup} disabled={busy} onChange={() => setCleanup(false)} />{t("disconnectKeep")}</label>
            <label className="flex gap-2"><input type="radio" name="history" checked={cleanup} disabled={busy || !rooms.length} onChange={() => setCleanup(true)} />{t("disconnectClear")}</label>
          </>}
          {!failed && preview.isError ? (
            <Button variant="outline" disabled={busy} onClick={() => void preview.refetch()}>{t("loadFailed")} · {t("historyRetry")}</Button>
          ) : !failed && preview.isPending ? <p role="status">…</p> : <>
            <p>{rooms.length ? t("historyTotal", { count: rooms.length }) : t("emptyHistory")}</p>
            <div className="max-h-[32dvh] overflow-y-auto">
              {rooms.map((room) => (
                <label key={room.history_id} className="flex items-center gap-2 py-3">
                  <input type="checkbox" disabled={busy || !cleanup || !!failed} checked={selected.includes(room)}
                    onChange={(e) => setSelection(e.target.checked ? [...selected.map((r) => r.history_id), room.history_id]
                      : selected.filter((r) => r !== room).map((r) => r.history_id))} />
                  <span className="min-w-0 break-words">{room.name}</span>
                  {!room.matched && <span className="text-xs">{t("unknownLogin")}</span>}
                  {room.shared && <span className="text-xs">{t("sharedHistory")}</span>}
                </label>
              ))}
            </div>
          </>}
          {cleanup && !failed && <p aria-live="polite">{t("confirmHistory", { selection: count })}</p>}
          <div className="flex flex-wrap justify-end gap-2">
            <Dialog.Close asChild><Button variant="outline" disabled={busy}>{t("cancel")}</Button></Dialog.Close>
            <Button variant="destructive" disabled={busy || (cleanup && !selected.length)} onClick={() => void submit()}>
              {failed ? t("historyRetry") : cleanup ? t("disconnectClear") : t("disconnectKeep")}
            </Button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
