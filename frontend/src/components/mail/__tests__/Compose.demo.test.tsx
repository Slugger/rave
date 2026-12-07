import { act, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithIntl } from "@/test/intl";

const h = vi.hoisted(() => ({ demo: false, upload: vi.fn() }));

vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), info: vi.fn(), dismiss: vi.fn() }) }));
vi.mock("@/hooks/useCompose", () => {
  const m = () => ({ isPending: false, mutate: vi.fn(), mutateAsync: vi.fn() });
  return {
    useEnqueueOutbox: m,
    useCancelOutbox: m,
    useSaveDraft: m,
    useUploadAttachment: () => ({ isPending: false, mutate: h.upload, mutateAsync: h.upload }),
    useDeleteAttachment: m,
    useDeleteDraft: m,
  };
});
vi.mock("@/hooks/usePgp", () => ({ usePgpKeys: () => ({ data: null }), useServerCapability: (cap: string) => cap === "demo" && h.demo }));
vi.mock("@/hooks/useIdentities", () => ({ useIdentities: () => ({ data: [] }) }));
vi.mock("@/hooks/useDisplayPreferences", () => ({ useDisplayPreferences: () => ({ data: { undo_send_delay: 5 } }) }));
vi.mock("@/hooks/useIsMobile", () => ({ useIsMobile: () => false }));
vi.mock("@/hooks/useAutocomplete", () => ({ useAutocomplete: () => ({ results: [] }) }));
vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({ setQueryData: vi.fn() }) }));
vi.mock("next/dynamic", () => ({ default: () => () => <div data-testid="rich-text-editor" /> }));

import { ComposeDialog } from "../ComposeDialog";
import { useComposeStore } from "@/stores/useComposeStore";

function open() {
  act(() => useComposeStore.getState().openCompose());
  renderWithIntl(<ComposeDialog />);
  act(() => useComposeStore.setState({ isHtml: false }));
}

beforeEach(() => {
  h.demo = false;
  h.upload.mockReset();
});

afterEach(() => {
  act(() => useComposeStore.getState().reset());
});

describe("attaching in the public demo", () => {
  it("shows Attach disabled; a tap tells why and opens no file picker", () => {
    h.demo = true;
    open();
    const attach = screen.getByRole("button", { name: "Attach files" });
    expect(attach.getAttribute("aria-disabled")).toBe("true");
    const note = document.getElementById(attach.getAttribute("aria-describedby")!)!;
    expect(note.textContent).toBe("Not available in the demo: uploads are turned off");
    // Hidden until asked for, but still the button's description.
    expect(note.className).toContain("sr-only");
    const picker = vi.spyOn(HTMLInputElement.prototype, "click");
    fireEvent.click(attach);
    expect(note.className).not.toContain("sr-only");
    expect(picker).not.toHaveBeenCalled();
    picker.mockRestore();
  });

  it("is a plain Attach button outside the demo", () => {
    open();
    const attach = screen.getByTitle("Attach files");
    expect(attach.hasAttribute("aria-disabled")).toBe(false);
    expect(document.querySelector("[data-demo-locked]")).toBeNull();
  });
});
