"use client";

import { Bookmark, Hash, MailPlus, SlidersHorizontal, UserPlus } from "lucide-react";
import { DrawerItem, TabDrawer, openSettings } from "@/components/shared/TabDrawer";
import { useTranslations } from "@/lib/i18n";
import { useChatNewStore } from "@/stores/useChatNewStore";

/**
 * The Chat tab's ☰ (phones, compact desktop): a new chat, joining a room by
 * its address, saved messages, the
 * invitations when there are any (they sit above the chat list), and Chat
 * settings; the drawer's Settings opens Settings itself.
 */
export function ChatTabMenu({ invites, onSaved }: { invites: number; onSaved: () => void }) {
  const t = useTranslations("chat");
  const openNew = useChatNewStore((s) => s.open);
  return (
    <TabDrawer title={t("title")} className="-my-2 -ml-2.5">
      {(close) => (
        <>
          <DrawerItem
            icon={<UserPlus className="size-4" />}
            label={t("newChat")}
            onClick={() => {
              close();
              openNew("new");
            }}
          />
          <DrawerItem
            icon={<Hash className="size-4" />}
            label={t("joinByAddress")}
            onClick={() => {
              close();
              openNew("join");
            }}
          />
          <DrawerItem
            icon={<Bookmark className="size-4" />}
            label={t("savedMessages")}
            onClick={() => {
              close();
              onSaved();
            }}
          />
          {invites > 0 && (
            <DrawerItem
              icon={<MailPlus className="size-4" />}
              label={t("invites")}
              count={invites}
              onClick={() => {
                close();
                document.querySelector('[data-testid="chat-invites"]')?.scrollIntoView({ block: "start" });
              }}
            />
          )}
          <DrawerItem
            icon={<SlidersHorizontal className="size-4" />}
            label={t("chatSettings")}
            onClick={() => {
              close();
              openSettings("chat");
            }}
          />
        </>
      )}
    </TabDrawer>
  );
}
