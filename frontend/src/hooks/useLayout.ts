"use client";

import { useSyncExternalStore } from "react";
import { getLayout, getServerLayout, subscribeLayout, type Layout } from "@/lib/layout";

/**
 * The layout in use (phone, compact desktop or desktop; see lib/layout), kept
 * up to date. "desktop" on the server and in the first render.
 */
export function useLayout(): Layout {
  return useSyncExternalStore(subscribeLayout, getLayout, getServerLayout);
}
