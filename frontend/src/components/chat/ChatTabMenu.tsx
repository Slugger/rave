"use client";

import { Bookmark, MailPlus, SlidersHorizontal } from "lucide-react";
import { DrawerItem, TabDrawer, openSettings } from "@/components/shared/TabDrawer";
import { useTranslations } from "@/lib/i18n";

/**
 * The Chat tab's ☰ (phones, compact desktop): saved messages, the
 * invitations when there are any (they sit above the chat list), and Chat
 * settings; the drawer's Settings opens Settings itself.
 */
export function ChatTabMenu({ invites, onSaved }: { invites: number; onSaved: () => void }) {
  const t = useTranslations("chat");
  return (
    <TabDrawer title={t("title")} className="-my-2 -ml-2.5">
      {(close) => (
        <>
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
