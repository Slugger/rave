"use client";

import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { MailOpen } from "lucide-react";
import { useTranslations } from "@/lib/i18n";
import { useMailUnread, useMarkAllMailRead } from "@/hooks/useNavBadges";
import { ConfirmReadDialog, useNavUnreadLabel, type NavMenuItem } from "./NavBadge";

/** A navigation destination's badge: its count, label with the count, menu entries and their dialog. */
export interface NavBadgeState {
  unread: number;
  label: string;
  items: NavMenuItem[];
  dialog: ReactNode;
}

/**
 * The Mail icon's badge and menu: unread mail as the tab title counts it, and
 * "Mark all as read", which asks first (how many, and that spam, trash, drafts
 * and sent are left alone).
 */
export function useMailNavBadge(): NavBadgeState {
  const t = useTranslations("nav");
  const unreadLabel = useNavUnreadLabel();
  const unread = useMailUnread();
  // The count when the dialog opened: it stays while the folders are marked.
  const [asked, setAsked] = useState<number | null>(null);
  const mark = useMarkAllMailRead();
  const confirm = () =>
    mark.mutate(undefined, {
      onSuccess: (r) => {
        toast.success(t("markedAllMailRead", { count: r.marked }));
        if (r.failed > 0) toast.error(t("markAllMailReadPartly", { count: r.failed }));
      },
      onError: () => toast.error(t("markAllMailReadFailed")),
      onSettled: () => setAsked(null),
    });
  return {
    unread,
    label: unreadLabel(t("mail"), unread),
    items: [
      {
        key: "mark-all-read",
        label: t("markAllMailRead"),
        icon: <MailOpen className="size-3.5" aria-hidden />,
        disabled: unread === 0 || mark.isPending,
        onSelect: () => setAsked(unread),
      },
    ],
    dialog: (
      <ConfirmReadDialog
        open={asked !== null}
        onOpenChange={(o) => !o && setAsked(null)}
        title={t("markAllMailReadTitle", { count: asked ?? unread })}
        description={t("markAllMailReadDescription")}
        confirmLabel={t("markAllMailReadConfirm")}
        pendingLabel={t("marking")}
        pending={mark.isPending}
        onConfirm={confirm}
      />
    ),
  };
}
