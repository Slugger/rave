import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";

const toast = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({ toast }));
vi.mock("@/hooks/useNotificationPreferences", () => ({
  useNotificationPreferences: () => ({ data: { enabled: true, folders: ["INBOX", "Work"], sound: false } }),
}));
vi.mock("@/hooks/useQuietHours", () => ({ useQuietHours: () => ({ prefs: { enabled: false, start: "22:00", end: "08:00" } }), isQuietTime: () => false }));
vi.mock("@/lib/pushThisDevice", () => ({ subscribeToPush: vi.fn(() => Promise.resolve()), usePushThisDevice: () => true }));
vi.mock("@/lib/nativeBridge", () => ({ isNativeApp: () => false }));

import { useNotifications } from "../useNotifications";

describe("in-app new mail notices", () => {
  beforeEach(() => {
    toast.mockReset();
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
  });

  it("a folder change with nothing new (a delete) shows nothing", () => {
    const { result } = renderHook(() => useNotifications());
    act(() => result.current.handleEvent({ type: "FolderStateChanged", data: { folder: "Work", count: 0 } } as never));
    expect(toast).not.toHaveBeenCalled();
  });

  it("new mail in a watched folder shows a notice", () => {
    const { result } = renderHook(() => useNotifications());
    act(() =>
      result.current.handleEvent({ type: "FolderStateChanged", data: { folder: "Work", count: 1, latest_subject: "Hello", latest_from_name: "Ann" } } as never),
    );
    expect(toast).toHaveBeenCalledTimes(1);
  });
});
