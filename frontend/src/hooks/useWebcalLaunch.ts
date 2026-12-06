"use client";

import { useEffect } from "react";
import { useSubscriptionDialog } from "@/hooks/useCalendarSubscriptions";
import { useServerCapability } from "@/hooks/usePgp";
import { webcalFromSearch, withoutWebcal } from "@/lib/webcal";

/**
 * Opened from a webcal: link (`mail?webcal=...`, the manifest's protocol
 * handler): the subscription dialog with the link filled in, then the
 * parameter is dropped from the address. Nothing where the server does not
 * fetch subscriptions (the demo).
 */
export function useWebcalLaunch() {
  const available = useServerCapability("calendar_subscriptions", false);
  useEffect(() => {
    if (!available) return;
    const url = webcalFromSearch(window.location.search);
    if (url === null) return;
    useSubscriptionDialog.getState().openNew(url);
    history.replaceState(history.state, "", window.location.pathname + withoutWebcal(window.location.search) + window.location.hash);
  }, [available]);
}
