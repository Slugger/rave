import { act, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installFakeBridge, type FakeBridge } from "@/test/fakeNativeBridge";

const h = vi.hoisted(() => ({
  prefs: { enabled: true, sound: false, folders: ["INBOX"] },
  apiPost: vi.fn(),
  apiGet: vi.fn(),
  unsubscribe: vi.fn(),
  subscribe: vi.fn(),
  hasSub: true,
}));

vi.mock("@/hooks/useNotificationPreferences", () => ({
  useNotificationPreferences: () => ({ data: h.prefs, isLoading: false }),
  useUpdateNotificationPreferences: () => ({ mutate: vi.fn() }),
}));
vi.mock("@/hooks/useFolders", () => ({ useFolders: () => ({ data: { folders: [{ name: "INBOX" }] } }) }));
vi.mock("@/hooks/useQuietHours", () => ({
  useQuietHours: () => ({ prefs: { enabled: false, start: "22:00", end: "08:00" }, update: vi.fn() }),
  isQuietTime: () => false,
}));
vi.mock("@/hooks/useSessions", () => ({ usePushDevices: () => ({ data: [], isLoading: false }) }));
vi.mock("@/hooks/usePgp", () => ({ useServerCapability: () => true }));
vi.mock("@/lib/api", () => ({
  apiPost: (...a: unknown[]) => h.apiPost(...a),
  apiGet: (...a: unknown[]) => h.apiGet(...a),
  apiDelete: vi.fn(),
}));
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));

import { NotificationSettings } from "../NotificationSettings";
import { useNotifications } from "@/hooks/useNotifications";
import { PUSH_THIS_DEVICE_KEY } from "@/lib/pushThisDevice";
import { useAuthStore } from "@/stores/useAuthStore";

const ENDPOINT = "https://push.example.com/send/abc";
const KEY = "BAAA";

function installPush() {
  const sub = {
    endpoint: ENDPOINT,
    options: { applicationServerKey: null },
    unsubscribe: () => h.unsubscribe(),
    toJSON: () => ({ endpoint: ENDPOINT, keys: { p256dh: "p", auth: "a" } }),
  };
  const reg = {
    pushManager: {
      getSubscription: async () => (h.hasSub ? sub : null),
      subscribe: async () => {
        h.subscribe();
        h.hasSub = true;
        return sub;
      },
    },
  };
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: { ready: Promise.resolve(reg), getRegistration: async () => reg },
  });
  Object.defineProperty(window, "PushManager", { configurable: true, value: function PushManager() {} });
  Object.defineProperty(window, "Notification", {
    configurable: true,
    value: Object.assign(vi.fn(), { permission: "granted", requestPermission: async () => "granted" }),
  });
}

let bridge: FakeBridge | null = null;
const renderIt = () => render(<QueryClientProvider client={new QueryClient()}><NotificationSettings /></QueryClientProvider>);
const deviceSwitch = () => screen.getByRole("switch", { name: "On this device" });
const masterSwitch = () => screen.getByRole("switch", { name: "New mail notifications" });
const folderBox = () => screen.getByRole("checkbox", { name: /inbox/i });

beforeEach(() => {
  h.prefs = { enabled: true, sound: false, folders: ["INBOX"] };
  h.hasSub = true;
  h.apiPost.mockReset().mockResolvedValue({});
  h.apiGet.mockReset().mockResolvedValue({ key: KEY });
  h.unsubscribe.mockReset().mockImplementation(async () => {
    h.hasSub = false;
    return true;
  });
  h.subscribe.mockReset();
  localStorage.clear();
  useAuthStore.setState({ accounts: [{ id: "a1" }, { id: "a2" }] as never, activeAccountId: "a1" });
  installPush();
});

afterEach(() => {
  bridge?.remove();
  bridge = null;
});

describe("notifications: all devices vs this device", () => {
  it("shows the master as all devices and a switch for this device, both on by default", () => {
    renderIt();
    expect(masterSwitch().getAttribute("aria-checked")).toBe("true");
    expect(screen.getByText("On all your devices")).toBeDefined();
    expect(deviceSwitch().getAttribute("aria-checked")).toBe("true");
  });

  it("turning this device off unsubscribes, deletes it on the server and remembers it", async () => {
    renderIt();
    fireEvent.click(deviceSwitch());
    await waitFor(() => expect(h.unsubscribe).toHaveBeenCalled());
    expect(h.apiPost).toHaveBeenCalledWith("/push/unsubscribe", { endpoint: ENDPOINT }, { "X-Active-Account": "a1" });
    expect(h.apiPost).toHaveBeenCalledWith("/push/unsubscribe", { endpoint: ENDPOINT }, { "X-Active-Account": "a2" });
    expect(localStorage.getItem(PUSH_THIS_DEVICE_KEY)).toBe("off");
    await waitFor(() => expect(deviceSwitch().getAttribute("aria-checked")).toBe("false"));
  });

  it("turning this device on again subscribes and forgets the choice", async () => {
    localStorage.setItem(PUSH_THIS_DEVICE_KEY, "off");
    h.hasSub = false;
    renderIt();
    expect(deviceSwitch().getAttribute("aria-checked")).toBe("false");
    fireEvent.click(deviceSwitch());
    await waitFor(() => expect(h.apiPost).toHaveBeenCalledWith("/push/subscribe", expect.objectContaining({ endpoint: ENDPOINT })));
    expect(h.subscribe).toHaveBeenCalled();
    expect(localStorage.getItem(PUSH_THIS_DEVICE_KEY)).toBeNull();
  });

  it("the master off dims folders, sound and quiet hours", () => {
    h.prefs = { ...h.prefs, enabled: false };
    renderIt();
    expect((folderBox() as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("switch", { name: "Notification sound" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("switch", { name: "Quiet hours" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("this device off does not dim folders, sound or quiet hours", () => {
    localStorage.setItem(PUSH_THIS_DEVICE_KEY, "off");
    renderIt();
    expect(deviceSwitch().getAttribute("aria-checked")).toBe("false");
    expect((folderBox() as HTMLButtonElement).disabled).toBe(false);
    expect((screen.getByRole("switch", { name: "Notification sound" }) as HTMLButtonElement).disabled).toBe(false);
    expect((screen.getByRole("switch", { name: "Quiet hours" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("in the app: no switch for this device, the app block handles it", () => {
    bridge = installFakeBridge();
    renderIt();
    expect(screen.queryByRole("switch", { name: "On this device" })).toBeNull();
    expect(screen.getByText("Notifications in the app")).toBeDefined();
    expect(masterSwitch()).toBeDefined();
  });
});

describe("useNotifications and this device", () => {
  it("subscribes this browser by default", async () => {
    renderHook(() => useNotifications(), { wrapper: ({ children }) => <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider> });
    await waitFor(() => expect(h.apiPost).toHaveBeenCalledWith("/push/subscribe", expect.anything()));
  });

  it("does not subscribe again when turned off on this device", async () => {
    localStorage.setItem(PUSH_THIS_DEVICE_KEY, "off");
    renderHook(() => useNotifications());
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(h.apiGet).not.toHaveBeenCalled();
    expect(h.apiPost).not.toHaveBeenCalled();
  });

  it("shows no in-page notification when turned off on this device", async () => {
    localStorage.setItem(PUSH_THIS_DEVICE_KEY, "off");
    delete (navigator as { serviceWorker?: unknown }).serviceWorker;
    const spy = vi.spyOn(document, "hasFocus").mockReturnValue(false);
    const { result } = renderHook(() => useNotifications());
    act(() => {
      result.current.handleEvent({ type: "NewMail", data: { folder: "INBOX", count: 1, latest_subject: "Hi" } } as never);
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
    expect(window.Notification as unknown as ReturnType<typeof vi.fn>).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it("shows the in-page notification when on and push is not active", async () => {
    delete (navigator as { serviceWorker?: unknown }).serviceWorker;
    const spy = vi.spyOn(document, "hasFocus").mockReturnValue(false);
    const { result } = renderHook(() => useNotifications());
    act(() => {
      result.current.handleEvent({ type: "NewMail", data: { folder: "INBOX", count: 1, latest_subject: "Hi" } } as never);
    });
    await waitFor(() => expect(window.Notification as unknown as ReturnType<typeof vi.fn>).toHaveBeenCalled());
    spy.mockRestore();
  });

  it.each([
    [false, true],
    [true, false],
  ])("the in-page notification follows the sound setting (sound %s: silent %s)", async (sound, silent) => {
    h.prefs = { enabled: true, sound, folders: ["INBOX"] };
    delete (navigator as { serviceWorker?: unknown }).serviceWorker;
    const spy = vi.spyOn(document, "hasFocus").mockReturnValue(false);
    const { result } = renderHook(() => useNotifications());
    act(() => {
      result.current.handleEvent({ type: "NewMail", data: { folder: "INBOX", count: 1, latest_subject: "Hi" } } as never);
    });
    const N = window.Notification as unknown as ReturnType<typeof vi.fn>;
    await waitFor(() => expect(N).toHaveBeenCalled());
    expect(N).toHaveBeenCalledWith("Hi", expect.objectContaining({ silent }));
    spy.mockRestore();
  });
});
