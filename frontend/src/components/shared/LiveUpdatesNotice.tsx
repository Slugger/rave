"use client";

import { useState } from "react";
import { Unplug, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useTranslations } from "@/lib/i18n";
import { LIVE_UPDATES_DOCS_URL, dismissLiveNotice, liveNoticeDismissed } from "@/lib/liveUpdates";

/**
 * Shown once the WebSocket proves broken (useWebSocket's liveUpdatesFailing):
 * new mail then only comes with polling, and the cause is usually a reverse
 * proxy without WebSocket upgrade. Dismissed for good in this browser.
 */
export function LiveUpdatesNotice() {
  const t = useTranslations("shell");
  const [dismissed, setDismissed] = useState(liveNoticeDismissed);
  if (dismissed) return null;
  return (
    <div
      role="status"
      className="fixed top-0 left-0 right-0 z-50 flex items-center gap-3 border-b border-border bg-accent/50 px-4 py-2 backdrop-blur-sm"
    >
      <Unplug className="size-4 shrink-0 text-amber-600" />
      <p className="flex-1 text-sm text-foreground">
        {t.rich("liveUpdatesOff", {
          link: (chunks) => (
            <a href={LIVE_UPDATES_DOCS_URL} target="_blank" rel="noopener noreferrer" className="underline">
              {chunks}
            </a>
          ),
        })}
      </p>
      <Button
        variant="ghost"
        size="icon-xs"
        onClick={() => {
          dismissLiveNotice();
          setDismissed(true);
        }}
        aria-label={t("dismiss")}
      >
        <X className="size-3.5" />
      </Button>
    </div>
  );
}
