"use client";

import { useEffect } from "react";
import { FlaskConical } from "lucide-react";
import { useServerCapability } from "@/hooks/usePgp";
import { useTranslations } from "@/lib/i18n";

/** Height of the banner; the app shell starts below it (--demo-banner-h). */
const HEIGHT = "1.5rem";

/**
 * The public demo (DEMO_MODE, capability `demo`): a slim bar over the app
 * saying the mail is made up, is reset every hour and never leaves the server.
 * It links to the demo's privacy text, which the server serves at
 * privacy.html in demo mode (relative: it sits next to the app's pages).
 */
export function DemoBanner() {
  const t = useTranslations("demo");
  const demo = useServerCapability("demo", false);

  useEffect(() => {
    if (!demo) return;
    document.documentElement.style.setProperty("--demo-banner-h", HEIGHT);
    return () => {
      document.documentElement.style.removeProperty("--demo-banner-h");
    };
  }, [demo]);

  if (!demo) return null;
  return (
    <div
      role="note"
      style={{ height: HEIGHT }}
      className="fixed top-0 right-0 left-0 z-40 flex items-center justify-center gap-1.5 truncate border-b border-amber-500/30 bg-amber-100 px-3 text-xs text-amber-900 dark:bg-amber-950 dark:text-amber-100"
    >
      <FlaskConical className="size-3.5 shrink-0" aria-hidden />
      <a href="privacy.html" target="_blank" rel="noopener noreferrer" className="truncate underline-offset-2 hover:underline">
        {t("banner")}
      </a>
    </div>
  );
}
