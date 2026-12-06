"use client";

import { useSyncExternalStore } from "react";
import { apiGet, apiPost } from "@/lib/api";
import { useAuthStore } from "@/stores/useAuthStore";

/**
 * Notifications on this browser (Settings → Notifications → On this device).
 * The server's `enabled` pref is the master for all devices; this choice only
 * says whether this browser takes part. Kept in localStorage, per device.
 */
export const PUSH_THIS_DEVICE_KEY = "rave.pushThisDevice";
const CHANGED = "rave-push-this-device";
/** Turned off here while storage is unavailable. */
let memoryOff = false;

/** On unless turned off on this device. */
export function pushThisDeviceOn(): boolean {
  try {
    return localStorage.getItem(PUSH_THIS_DEVICE_KEY) !== "off";
  } catch {
    return true;
  }
}

function remember(on: boolean): void {
  memoryOff = false;
  try {
    if (on) localStorage.removeItem(PUSH_THIS_DEVICE_KEY);
    else localStorage.setItem(PUSH_THIS_DEVICE_KEY, "off");
  } catch {
    // No storage: the choice lasts until the page is reloaded.
    memoryOff = !on;
  }
  window.dispatchEvent(new Event(CHANGED));
}

function readOn(): boolean {
  return pushThisDeviceOn() && !memoryOff;
}

function subscribe(onChange: () => void): () => void {
  const onStorage = (e: StorageEvent) => {
    if (e.key === null || e.key === PUSH_THIS_DEVICE_KEY) onChange();
  };
  window.addEventListener(CHANGED, onChange);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(CHANGED, onChange);
    window.removeEventListener("storage", onStorage);
  };
}

/** Whether this device gets notifications, following changes from any tab. */
export function usePushThisDevice(): boolean {
  return useSyncExternalStore(subscribe, readOn, () => true);
}

function urlBase64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const padded = (b64 + "===".slice((b64.length + 3) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(padded);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

/** Subscribe this browser to Web Push and register it with the server. */
export async function subscribeToPush(): Promise<boolean> {
  if (!("serviceWorker" in navigator) || !("PushManager" in window)) return false;
  const reg = await navigator.serviceWorker.ready;
  const { key } = await apiGet<{ key: string }>("/push/key");
  const serverKey = urlBase64ToBytes(key);
  let sub = await reg.pushManager.getSubscription();
  // A subscription made for another server key cannot be used: replace it.
  const current = sub?.options.applicationServerKey;
  if (sub && current && new Uint8Array(current).toString() !== serverKey.toString()) {
    await sub.unsubscribe();
    sub = null;
  }
  if (!sub) {
    sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: serverKey });
  }
  await apiPost("/push/subscribe", sub.toJSON() as Record<string, unknown>);
  return true;
}

/**
 * Turn notifications off on this device: remember it, remove this browser's
 * subscription on the server (for every signed-in account) and in the browser.
 */
export async function turnOffPushThisDevice(): Promise<void> {
  remember(false);
  let sub: PushSubscription | null = null;
  try {
    if ("serviceWorker" in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      sub = (await reg?.pushManager.getSubscription()) ?? null;
    }
  } catch {
    sub = null;
  }
  if (!sub) return;
  const endpoint = sub.endpoint;
  const accounts = useAuthStore.getState().accounts;
  const ids = accounts.length > 0 ? accounts.map((a) => a.id) : [null];
  const results = await Promise.allSettled(
    ids.map((id) => apiPost("/push/unsubscribe", { endpoint }, id ? { "X-Active-Account": id } : {})),
  );
  await sub.unsubscribe().catch(() => false);
  const failed = results.find((r) => r.status === "rejected");
  if (failed) throw (failed as PromiseRejectedResult).reason;
}

/** Turn notifications on again on this device (asking for permission if needed). */
export async function turnOnPushThisDevice(): Promise<NotificationPermission> {
  remember(true);
  if (!("Notification" in window)) return "denied";
  let permission = Notification.permission;
  if (permission === "default") permission = await Notification.requestPermission();
  if (permission === "granted") await subscribeToPush();
  return permission;
}
