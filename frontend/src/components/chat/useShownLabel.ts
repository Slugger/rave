"use client";

import { useCallback } from "react";
import { shownLabel } from "@/lib/chat";
import { useTranslations } from "@/lib/i18n";
import type { ChatShown } from "@/types/chat";

/** The translated label for a message that is not plain text (lib/chat: shownLabel), or null. */
export function useShownLabel() {
  const t = useTranslations("chat");
  return useCallback(
    (m: ChatShown): string | null => {
      const l = shownLabel(m);
      if (!l) return null;
      switch (l.key) {
        case "fileNamed":
          return t("fileNamed", { name: l.name });
        case "contactNamed":
          return t("contactNamed", { name: l.name });
        case "pollNamed":
          return t("pollNamed", { question: l.question });
        default:
          return t(l.key);
      }
    },
    [t],
  );
}
