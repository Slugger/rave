"use client";

import { Loader2 } from "lucide-react";
import { useChatSearchStatus } from "@/hooks/useChatSearch";
import { formatNumber } from "@/lib/i18n/format";
import { useTranslations } from "@/lib/i18n";
import { SettingsRow, SettingsSection } from "./SettingsUi";

/**
 * Settings → Chat → Search index: how far the chats' history is indexed (asked
 * again every 5 s while shown and not done), and that the index is kept on
 * this server. Not shown when the server has no chat search.
 */
export function ChatSearchIndexSetting() {
  const t = useTranslations("settings.chat");
  const { data, isError } = useChatSearchStatus(true);
  if (isError) return null;
  return (
    <SettingsSection>
      <SettingsRow id="setting-chat-search" label={t("searchIndex")} description={t("searchPrivacy")}>
        <span className="text-sm text-muted-foreground" data-testid="chat-search-index-status">
          {!data ? (
            <Loader2 className="size-4 animate-spin" aria-hidden />
          ) : data.done ? (
            t("searchDone", { count: data.messages })
          ) : (
            t("searchIndexing", { percent: formatNumber(Math.max(0, Math.min(100, data.percent)) / 100, { style: "percent" }) })
          )}
        </span>
      </SettingsRow>
    </SettingsSection>
  );
}
