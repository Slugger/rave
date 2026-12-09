import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installFakeBridge, type FakeBridge } from "@/test/fakeNativeBridge";

const fetchAccounts = vi.fn();
const apiPost = vi.fn();
const apiPostFormData = vi.fn();
vi.mock("@/lib/api", () => ({
  fetchAccounts: () => fetchAccounts(),
  apiPost: (path: string, body: unknown) => apiPost(path, body),
  apiPostFormData: (path: string, form: FormData) => apiPostFormData(path, form),
}));
const toast = vi.hoisted(() => ({ error: vi.fn(), warning: vi.fn(), success: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

import { handleBack, useNativeBridge, useNativeCompose } from "../useNativeBridge";
import { clearPendingCompose, nativeDeviceId } from "@/lib/nativeBridge";
import { ApiRequestError } from "@/lib/apiErrors";
import { useComposeStore } from "@/stores/useComposeStore";
import { useUiStore } from "@/stores/useUiStore";
import { RESUME_EVENT } from "@/lib/mailResume";
import { COMPACT_DESKTOP_QUERY, PHONE_QUERY } from "@/lib/breakpoints";
import { refreshLayout } from "@/lib/layout";

let bridge: FakeBridge;

function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>;
}

const mount = () => renderHook(() => useNativeBridge(), { wrapper });
const of = (type: string) => bridge.sent.filter((m) => m.type === type);

function phoneWidth(phone: boolean) {
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: phone && q === PHONE_QUERY, addEventListener() {}, removeEventListener() {} }));
  refreshLayout();
}

beforeEach(() => {
  bridge = installFakeBridge();
  sessionStorage.clear();
  localStorage.clear();
  clearPendingCompose();
  useComposeStore.getState().reset();
  useUiStore.getState().selectMessage(null);
  useUiStore.getState().setMobileSearchOpen(false);
  fetchAccounts.mockReset();
  apiPost.mockReset();
  apiPostFormData.mockReset();
  toast.error.mockReset();
  window.location.hash = "";
  phoneWidth(false);
});

afterEach(() => {
  bridge.remove();
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

describe("the page inside the Android app", () => {
  it("says it is ready, and nothing happens outside the app", () => {
    bridge.remove();
    const outside = mount();
    expect(bridge.sent).toEqual([]);
    outside.unmount();
    bridge = installFakeBridge();
    mount();
    expect(of("ready")).toHaveLength(1);
    expect(of("can-go-back")).toEqual([{ type: "can-go-back", value: false }]);
  });

  it("registers the app for push with its session and answers", async () => {
    apiPost.mockResolvedValue({ id: "abc" });
    mount();
    const reg = { device_id: "3f2b8c1e-0000-4000-8000-000000000001", push_ref: "ref-1", p256dh: "BPk", auth: "QUFB", name: "Pixel 8" };
    act(() => bridge.send({ type: "push-registration", ...reg }));
    await waitFor(() => expect(of("push-registered")).toEqual([{ type: "push-registered", ok: true }]));
    expect(apiPost).toHaveBeenCalledWith("/push/native", { ...reg, platform: "android" });
    expect(nativeDeviceId()).toBe(reg.device_id);

    apiPost.mockRejectedValue(new Error("Not signed in"));
    act(() => bridge.send({ type: "push-registration", ...reg, push_ref: "ref-2" }));
    await waitFor(() => expect(of("push-registered")).toHaveLength(2));
    expect(of("push-registered")[1]).toEqual({ type: "push-registered", ok: false, error: "Not signed in" });
  });

  it("passes the relay's ref error on as a whole word, untranslated", async () => {
    mount();
    const reg = { device_id: "3f2b8c1e-0000-4000-8000-000000000001", push_ref: "ref-1", p256dh: "BPk", auth: "QUFB", name: "Pixel 8" };
    for (const code of ["invalid_ref", "unknown_ref"]) {
      const message = `${code}: the push relay does not accept this push_ref; register a new token`;
      apiPost.mockRejectedValueOnce(new ApiRequestError({ code: "BAD_REQUEST", message }, 400));
      act(() => bridge.send({ type: "push-registration", ...reg }));
    }
    await waitFor(() => expect(of("push-registered")).toHaveLength(2));
    const errors = of("push-registered").map((m) => String(m.error));
    expect(errors[0]).toMatch(/\binvalid_ref\b/);
    expect(errors[1]).toMatch(/\bunknown_ref\b/);
    expect(of("push-registered").every((m) => m.ok === false)).toBe(true);
  });

  it("opens a new message with the app's fields and uploads its attachments", async () => {
    fetchAccounts.mockResolvedValue({ accounts: [{ id: "a1" }] });
    apiPostFormData.mockImplementation(async (_path: string, form: FormData) => ({
      attachments: (form.getAll("file") as File[]).map((f, i) => ({ id: `att${i}`, filename: f.name, content_type: f.type, size: f.size })),
    }));
    mount();
    act(() =>
      bridge.send({
        type: "compose",
        to: "ann@example.com; bo@example.com",
        cc: "cy@example.com",
        bcc: "",
        subject: "Photos",
        body: "Here they are",
        attachments: [{ name: "a.jpg", type: "image/jpeg", data: "/9j/4A==" }],
      }),
    );
    await waitFor(() => expect(useComposeStore.getState().attachments).toHaveLength(1));
    const s = useComposeStore.getState();
    expect(s.isOpen).toBe(true);
    expect(s.to).toBe("ann@example.com, bo@example.com");
    expect(s.cc).toBe("cy@example.com");
    expect(s.showCc).toBe(true);
    expect(s.subject).toBe("Photos");
    expect(s.body).toContain("Here they are");
    const [path, form] = apiPostFormData.mock.calls[0] as [string, FormData];
    expect(path).toBe(`/drafts/${s.draftId}/attachments`);
    expect((form.getAll("file") as File[]).map((f) => [f.name, f.type, f.size])).toEqual([["a.jpg", "image/jpeg", 4]]);
  });

  it("keeps the new message through the sign-in", async () => {
    fetchAccounts.mockRejectedValueOnce(new Error("401"));
    const first = mount();
    act(() => bridge.send({ type: "compose", to: "ann@example.com", subject: "Later", attachments: [] }));
    await waitFor(() => expect(fetchAccounts).toHaveBeenCalledTimes(1));
    first.unmount();
    expect(useComposeStore.getState().isOpen).toBe(false);

    fetchAccounts.mockResolvedValue({ accounts: [{ id: "a1" }] });
    renderHook(() => useNativeCompose());
    await waitFor(() => expect(useComposeStore.getState().isOpen).toBe(true));
    expect(useComposeStore.getState().subject).toBe("Later");
  });

  it("opens only in-app views", () => {
    mount();
    act(() => bridge.send({ type: "open", hash: "#/mail/INBOX/42" }));
    expect(window.location.hash).toBe("#/mail/INBOX/42");
    act(() => bridge.send({ type: "open", hash: "javascript:alert(1)" }));
    act(() => bridge.send({ type: "open", hash: "#/elsewhere" }));
    expect(window.location.hash).toBe("#/mail/INBOX/42");
  });

  it("refetches the opened message's folder list and the folder counts", () => {
    const qc = new QueryClient();
    const invalidate = vi.spyOn(qc, "invalidateQueries");
    renderHook(() => useNativeBridge(), {
      wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>,
    });
    act(() => bridge.send({ type: "open", hash: "#/mail/Work%2FProjects/7" }));
    expect(invalidate.mock.calls.map(([f]) => f?.queryKey)).toEqual([["messages", "Work/Projects"], ["folders"]]);

    invalidate.mockClear();
    act(() => bridge.send({ type: "open", hash: "#/calendar" }));
    act(() => bridge.send({ type: "open", hash: "#/elsewhere" }));
    expect(invalidate).not.toHaveBeenCalled();
  });

  it("passes the app's resume on to the page (useWebSocket reconnects and refetches)", () => {
    mount();
    const resumed = vi.fn();
    window.addEventListener(RESUME_EVENT, resumed);
    act(() => bridge.send({ type: "resume" }));
    window.removeEventListener(RESUME_EVENT, resumed);
    expect(resumed).toHaveBeenCalledTimes(1);
  });

  it("Back closes the top-most thing, or says there was none", async () => {
    mount();
    act(() => bridge.send({ type: "back" }));
    expect(of("back-result")).toEqual([{ type: "back-result", handled: false }]);

    // A dialog: closed as Escape would.
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("data-state", "open");
    const escapes: string[] = [];
    dialog.addEventListener("keydown", (e) => escapes.push(e.key));
    document.body.appendChild(dialog);
    await waitFor(() => expect(of("can-go-back").at(-1)).toEqual({ type: "can-go-back", value: true }));
    act(() => bridge.send({ type: "back" }));
    expect(escapes).toEqual(["Escape"]);
    expect(of("back-result").at(-1)).toEqual({ type: "back-result", handled: true });
    dialog.remove();
    await waitFor(() => expect(of("can-go-back").at(-1)).toEqual({ type: "can-go-back", value: false }));

    // Compose (when not shown as a dialog yet).
    act(() => useComposeStore.getState().openCompose());
    await waitFor(() => expect(of("can-go-back").at(-1)).toEqual({ type: "can-go-back", value: true }));
    expect(handleBack()).toBe(true);
    expect(useComposeStore.getState().isOpen).toBe(false);

    // Compose shown as its window: Back goes through the window's save-and-close,
    // not a synthetic Escape, so the draft is saved.
    act(() => useComposeStore.getState().openCompose());
    const saved: string[] = [];
    useComposeStore.setState({ saveAndClose: () => { saved.push("draft"); useComposeStore.getState().closeCompose(); } });
    const win = document.createElement("div");
    win.setAttribute("role", "dialog");
    win.setAttribute("data-state", "open");
    win.setAttribute("data-testid", "compose-dialog-content-transition");
    const winEscapes: string[] = [];
    win.addEventListener("keydown", (e) => winEscapes.push(e.key));
    document.body.appendChild(win);
    expect(handleBack()).toBe(true);
    expect(saved).toEqual(["draft"]);
    expect(winEscapes).toEqual([]);
    expect(useComposeStore.getState().isOpen).toBe(false);
    win.remove();
    useComposeStore.setState({ saveAndClose: null });

    // The open message on a phone: back to the list. Not on a wide screen.
    act(() => useUiStore.getState().selectMessage(7));
    expect(handleBack()).toBe(false);
    phoneWidth(true);
    expect(handleBack()).toBe(true);
    expect(useUiStore.getState().selectedMessageUid).toBeNull();
    expect(handleBack()).toBe(false);
  });

  it("Back from a message opened during a selection on a phone keeps the selection", () => {
    phoneWidth(true);
    const ui = useUiStore.getState();
    act(() => {
      ui.toggleBulkSelect(1);
      ui.toggleBulkSelect(2);
      // Opened anyway, e.g. from a notification.
      ui.selectMessage(9);
    });
    expect(useUiStore.getState().mobilePanelView).toBe("reading");

    expect(handleBack()).toBe(true);
    expect(useUiStore.getState().selectedMessageUid).toBeNull();
    expect(useUiStore.getState().selectedMessageUids).toEqual([1, 2]);
    expect(useUiStore.getState().bulkSelectMode).toBe(true);

    // Back again, in the list: now the selection ends.
    expect(handleBack()).toBe(true);
    expect(useUiStore.getState().selectedMessageUids).toEqual([]);
    expect(handleBack()).toBe(false);
  });

  it("Back closes the folder drawer on a phone and in the compact desktop layout, not on a wide screen", () => {
    const layout = (query: string | null) => {
      vi.stubGlobal("matchMedia", (q: string) => ({ matches: q === query, addEventListener() {}, removeEventListener() {} }));
      refreshLayout();
    };
    for (const query of [PHONE_QUERY, COMPACT_DESKTOP_QUERY]) {
      layout(query);
      act(() => useUiStore.getState().setMobilePanelView("sidebar"));
      expect(handleBack()).toBe(true);
      expect(useUiStore.getState().mobilePanelView).toBe("list");
      expect(handleBack()).toBe(false);
    }
    // Wide: the folder tree is a column, a left-over drawer state is not Back's to close.
    layout(null);
    act(() => useUiStore.getState().setMobilePanelView("sidebar"));
    expect(handleBack()).toBe(false);
  });
});
