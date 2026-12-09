"use client";

import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useAnswerInvite } from "@/hooks/useChat";
import { useTranslations } from "@/lib/i18n";
import type { ChatInvite } from "@/types/chat";
import { NetworkBadge } from "./RoomList";

/** Invitations to chats, above the chat list: accept or decline each. */
export function Invites({ invites }: { invites: ChatInvite[] }) {
  const t = useTranslations("chat");
  const answer = useAnswerInvite();
  if (invites.length === 0) return null;

  const reply = (invite: ChatInvite, accept: boolean) =>
    answer.mutate(
      { room: invite.id, accept },
      { onError: (err) => toast.error(t(accept ? "inviteAcceptFailed" : "inviteDeclineFailed", { error: err.message })) },
    );

  return (
    <section aria-label={t("invites")} className="border-b border-border bg-muted/40" data-testid="chat-invites">
      <h2 className="px-3 pt-2 text-xs font-semibold uppercase text-muted-foreground">{t("invites")}</h2>
      <ul className="divide-y divide-border">
        {invites.map((inv) => {
          const busy = answer.isPending && answer.variables?.room === inv.id;
          const from = inv.inviter_name || inv.inviter;
          return (
            <li key={inv.id} className="space-y-1.5 px-3 py-2" data-testid="chat-invite">
              <div className="flex items-center gap-1.5">
                <span className="min-w-0 truncate text-sm font-medium">{inv.name || from || inv.id}</span>
                <NetworkBadge network={inv.network} server={inv.homeserver} />
              </div>
              {from && <p className="truncate text-xs text-muted-foreground">{t("invitedBy", { name: from })}</p>}
              <div className="flex gap-2">
                <Button size="sm" disabled={busy} onClick={() => reply(inv, true)}>
                  {t("inviteAccept")}
                </Button>
                <Button size="sm" variant="outline" disabled={busy} onClick={() => reply(inv, false)}>
                  {t("inviteDecline")}
                </Button>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
