"use client";

import { useEffect } from "react";
import { FlaskConical } from "lucide-react";
import { useServerCapability, useServerHealth } from "@/hooks/usePgp";
import { useTranslations } from "@/lib/i18n";

/** Height of the banner; the app shell starts below it (--demo-banner-h). */
const HEIGHT = "1.5rem";

/**
 * The public demo (DEMO_MODE, capability `demo`): a slim bar over the app
 * saying the mail is made up, is reset every hour and never leaves the server.
 * It links to the demo's privacy text, which the server serves at
 * privacy.html in demo mode (relative: it sits next to the app's pages), and
 * to a page about Rave when the server names one (DEMO_HOME_URL). That link
 * opens in the top window: framed by the docs site it shows the docs page
 * itself. On narrow screens (the docs site's phone frame is 390px wide) the
 * text is shorter, so the link stays in view.
 */
export function DemoBanner() {
  const t = useTranslations("demo");
  const demo = useServerCapability("demo", false);
  const homeUrl = safeHomeUrl(useServerHealth().data?.demo_home_url);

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
      <a href="privacy.html" target="_blank" rel="noopener noreferrer" className="min-w-0 truncate underline-offset-2 hover:underline">
        <span className="hidden sm:inline">{t("banner")}</span>
        <span className="sm:hidden">{t("bannerShort")}</span>
      </a>
      {homeUrl && (
        <>
          <span aria-hidden className="shrink-0">·</span>
          <a
            href={homeUrl}
            target="_top"
            rel="noopener"
            className="shrink-0 font-medium underline underline-offset-2"
          >
            {t("about")}
          </a>
        </>
      )}
    </div>
  );
}

/** The server's link, if it is an http(s) URL. */
function safeHomeUrl(url: string | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    return u.protocol === "https:" || u.protocol === "http:" ? u.href : null;
  } catch {
    return null;
  }
}
