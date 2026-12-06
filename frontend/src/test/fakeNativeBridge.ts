/** A stand-in for the Android app's `window.RaveNative` (see lib/nativeBridge). */
export type FakeBridge = {
  /** Messages the page sent to the app, parsed. */
  sent: Record<string, unknown>[];
  /** Deliver a message from the app to the page. */
  send: (message: Record<string, unknown>) => void;
  remove: () => void;
};

export function installFakeBridge(): FakeBridge {
  const sent: Record<string, unknown>[] = [];
  const bridge = {
    postMessage: (s: string) => sent.push(JSON.parse(s) as Record<string, unknown>),
    onmessage: null as ((event: { data: unknown }) => void) | null,
  };
  (window as unknown as { RaveNative?: unknown }).RaveNative = bridge;
  return {
    sent,
    send: (message) => bridge.onmessage?.({ data: JSON.stringify(message) }),
    remove: () => {
      delete (window as unknown as { RaveNative?: unknown }).RaveNative;
    },
  };
}
