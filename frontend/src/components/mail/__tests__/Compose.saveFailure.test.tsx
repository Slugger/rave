import { act, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithIntl } from "@/test/intl";

const h = vi.hoisted(() => ({
  mutateAsync: vi.fn(),
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), info: vi.fn(), dismiss: vi.fn() }),
}));

vi.mock("sonner", () => ({ toast: h.toast }));
vi.mock("@/hooks/useCompose", () => {
  const m = () => ({ isPending: false, mutate: vi.fn(), mutateAsync: vi.fn() });
  return {
    useEnqueueOutbox: m,
    useCancelOutbox: m,
    useSaveDraft: () => ({ isPending: false, mutate: vi.fn(), mutateAsync: h.mutateAsync }),
    useUploadAttachment: m,
    useDeleteAttachment: m,
    useDeleteDraft: m,
  };
});
vi.mock("@/hooks/usePgp", () => ({ usePgpKeys: () => ({ data: null }), useServerCapability: () => false }));
vi.mock("@/hooks/useIdentities", () => ({ useIdentities: () => ({ data: [] }) }));
vi.mock("@/hooks/useDisplayPreferences", () => ({ useDisplayPreferences: () => ({ data: { undo_send_delay: 5 } }) }));
vi.mock("@/hooks/useIsMobile", () => ({ useIsMobile: () => false }));
vi.mock("@/hooks/useAutocomplete", () => ({ useAutocomplete: () => ({ results: [] }) }));
vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({ setQueryData: vi.fn() }) }));
vi.mock("next/dynamic", () => ({ default: () => () => <div data-testid="rich-text-editor" /> }));

import { ComposeDialog } from "../ComposeDialog";
import { useComposeStore } from "@/stores/useComposeStore";
import { recallDraft } from "@/lib/recentDrafts";

type ToastOpts = { action: { label: string; onClick: () => void }; cancel: { label: string; onClick: () => void } };

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

/** Opens compose and types into it (after the opening, so it is unsaved). */
async function openAndWrite(locale: "en" | "sv" = "en") {
  act(() => useComposeStore.getState().openCompose());
  renderWithIntl(<ComposeDialog />, { locale });
  act(() => useComposeStore.setState({ to: "ann@example.com", subject: "Hello", body: "Some text", isHtml: false }));
}

beforeEach(() => {
  h.mutateAsync.mockReset();
  for (const f of [h.toast.success, h.toast.error, h.toast.dismiss]) f.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
  act(() => useComposeStore.getState().reset());
});

describe("a draft save that fails", () => {
  it("autosave: shows Not saved with the reason, cleared by the next good save", async () => {
    vi.useFakeTimers();
    h.mutateAsync.mockRejectedValueOnce(new Error("Network error"));
    await openAndWrite();
    await act(async () => {
      vi.advanceTimersByTime(15000);
    });
    await flush();
    const marker = screen.getByTestId("compose-not-saved");
    expect(marker.textContent).toBe("Not saved");
    expect(marker.getAttribute("title")).toBe("Network error");
    // Autosave stays quiet otherwise: compose open, no toast.
    expect(h.toast.error).not.toHaveBeenCalled();
    expect(useComposeStore.getState().isOpen).toBe(true);

    h.mutateAsync.mockResolvedValueOnce({ uid: 7 });
    await act(async () => {
      vi.advanceTimersByTime(15000);
    });
    await flush();
    expect(h.mutateAsync).toHaveBeenCalledTimes(2);
    expect(screen.queryByTestId("compose-not-saved")).toBeNull();
  });

  it("on close: compose comes back with the text and a Retry / Discard toast", async () => {
    h.mutateAsync.mockRejectedValueOnce(new Error("HTTP 502"));
    await openAndWrite();
    // Back in the Android app, as closing by hand.
    act(() => useComposeStore.getState().saveAndClose?.());
    expect(useComposeStore.getState().isOpen).toBe(false);
    await flush();

    const st = useComposeStore.getState();
    expect(st.isOpen).toBe(true);
    expect([st.to, st.subject, st.body]).toEqual(["ann@example.com", "Hello", "Some text"]);
    expect(recallDraft(st.draftId!)?.body).toBe("Some text");
    expect(h.toast.error).toHaveBeenCalledWith("Could not save the draft: HTTP 502", expect.anything());
    const opts = h.toast.error.mock.calls[0][1] as ToastOpts;
    expect([opts.action.label, opts.cancel.label]).toEqual(["Retry", "Discard"]);
    expect(screen.getByTestId("compose-not-saved").getAttribute("title")).toBe("HTTP 502");

    // Retry saves the same draft and closes.
    h.mutateAsync.mockResolvedValueOnce({ uid: 8 });
    act(() => opts.action.onClick());
    await flush();
    expect(h.mutateAsync).toHaveBeenCalledTimes(2);
    const id = h.mutateAsync.mock.calls[0][0].uuid;
    expect(id).toBeTruthy();
    expect(h.mutateAsync.mock.calls[1][0]).toMatchObject({ uuid: id, subject: "Hello", textBody: "Some text" });
    expect(useComposeStore.getState().isOpen).toBe(false);
    expect(h.toast.dismiss).toHaveBeenCalledWith(`draft-save-failed-${id}`);
  });

  it("on close: Discard closes compose without saving", async () => {
    h.mutateAsync.mockRejectedValueOnce(new Error("HTTP 500"));
    await openAndWrite();
    act(() => useComposeStore.getState().saveAndClose?.());
    await flush();
    expect(useComposeStore.getState().isOpen).toBe(true);
    const opts = h.toast.error.mock.calls[0][1] as ToastOpts;
    act(() => opts.cancel.onClick());
    expect(useComposeStore.getState().isOpen).toBe(false);
    expect(useComposeStore.getState().body).toBe("");
    expect(h.mutateAsync).toHaveBeenCalledTimes(1);
  });

  it("says so in Swedish", async () => {
    h.mutateAsync.mockRejectedValueOnce(new Error("HTTP 503"));
    await openAndWrite("sv");
    act(() => useComposeStore.getState().saveAndClose?.());
    await flush();
    expect(h.toast.error).toHaveBeenCalledWith("Kunde inte spara utkastet: HTTP 503", expect.anything());
    const opts = h.toast.error.mock.calls[0][1] as ToastOpts;
    expect([opts.action.label, opts.cancel.label]).toEqual(["Försök igen", "Släng"]);
    expect(screen.getByTestId("compose-not-saved").textContent).toBe("Inte sparat");
  });
});
