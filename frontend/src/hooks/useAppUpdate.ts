"use client";

import { useEffect } from "react";
import { toast } from "sonner";
import { useComposeStore } from "@/stores/useComposeStore";
import { translate } from "@/lib/i18n/runtime";

const CHECK_EVERY_MS = 5 * 60_000;

/** This build's id (next.config.ts); the server's pages carry the id of the build they belong to. */
const BUILD_ID = process.env.NEXT_PUBLIC_BUILD_ID ?? "";

/**
 * Whether the page the server sends now belongs to another build than the
 * running app. Compared by build id: the script tags of the running page are
 * no guide, since chunks loaded later (dialogs, other views) are never in the
 * page, which made every check after a while look like a new version.
 */
export function isOtherBuild(html: string, buildId: string = BUILD_ID): boolean {
  return buildId !== "" && html.includes("_next/static/") && !html.includes(buildId);
}

/**
 * Notice a new deploy and switch to it. The page is fetched again now and then;
 * when it belongs to another build, a newer version is out. The app then reloads
 * the next time it is in the background (not while a message is being written);
 * while in front it offers a Reload button.
 */
export function useAppUpdate() {
  useEffect(() => {
    if (!BUILD_ID) return;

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
        if (!isOtherBuild(html)) return;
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
