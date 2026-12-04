"use client";

import { useEffect } from "react";
import { toast } from "sonner";
import { useComposeStore } from "@/stores/useComposeStore";
import { translate } from "@/lib/i18n/runtime";

const CHECK_EVERY_MS = 5 * 60_000;

/**
 * Notice a new deploy and switch to it. The page is fetched again now and then;
 * when it no longer refers to the scripts this tab is running, a newer version
 * is out. The app then reloads the next time it is in the background (not while
 * a message is being written); while in front it offers a Reload button.
 */
export function useAppUpdate() {
  useEffect(() => {
    const running = Array.from(document.querySelectorAll<HTMLScriptElement>('script[src*="/_next/static/"]'))
      .map((s) => new URL(s.src).pathname);
    if (running.length === 0) return;

    let outdated = false;
    let offered = false;

    const reloadIfIdle = () => {
      if (outdated && document.hidden && !useComposeStore.getState().isOpen) window.location.reload();
    };

    const check = async () => {
      if (outdated) return;
      try {
        const res = await fetch(window.location.pathname, { cache: "no-store" });
        if (!res.ok) return;
        const html = await res.text();
        if (!running.some((path) => !html.includes(path))) return;
        outdated = true;
        reloadIfIdle();
        if (!offered && !document.hidden) {
          offered = true;
          const t = translate("shell");
          toast(t("newVersion"), {
            duration: Infinity,
            action: { label: t("reload"), onClick: () => window.location.reload() },
          });
        }
      } catch {
        // Offline or the server restarting: try again later.
      }
    };

    const onVisibility = () => {
      if (document.hidden) reloadIfIdle();
      else void check();
    };
    document.addEventListener("visibilitychange", onVisibility);
    const timer = window.setInterval(check, CHECK_EVERY_MS);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.clearInterval(timer);
    };
  }, []);
}
