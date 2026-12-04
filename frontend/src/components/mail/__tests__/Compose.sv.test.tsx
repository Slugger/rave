import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { renderWithIntl } from "@/test/intl";

const { composeState } = vi.hoisted(() => ({
  composeState: {
    isOpen: true,
    mode: "new" as "new" | "reply" | "forward",
    to: "",
    cc: "",
    bcc: "",
    subject: "",
    body: "",
    quotedHtml: "",
    quotedText: "",
    inReplyTo: null,
    references: null,
    draftId: null,
    showCc: false,
    showBcc: false,
    attachments: [],
    fromIdentityId: null,
    isHtml: false,
    signatureHtml: "",
    signatureEnabled: true,
    pgpMode: "off",
  } as Record<string, unknown>,
}));

vi.mock("@/stores/useComposeStore", () => {
  const useComposeStore = (selector?: (s: Record<string, unknown>) => unknown) => {
    const state = { ...composeState, setField: vi.fn(), setShowCc: vi.fn(), setShowBcc: vi.fn() };
    return selector ? selector(state) : state;
  };
  useComposeStore.getState = () => composeState;
  useComposeStore.setState = vi.fn();
  return {
    useComposeStore,
    replaceSignatureInBody: (b: string) => b,
    removeSignatureFromBody: (b: string) => b,
    injectSignature: (b: string) => b,
    bodyHasContent: (b: string) => !!b,
  };
});

vi.mock("@/hooks/useCompose", () => {
  const m = () => ({ isPending: false, mutate: vi.fn(), mutateAsync: vi.fn() });
  return {
    useEnqueueOutbox: m,
    useCancelOutbox: m,
    useSaveDraft: m,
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
import { AttachmentReminderDialog, DiscardAlertDialog, SendLaterMenu } from "../ComposeDialog/index";

describe("compose in Swedish", () => {
  it("labels the compose window in Swedish", () => {
    composeState.mode = "new";
    renderWithIntl(<ComposeDialog />, { locale: "sv" });
    expect(screen.getByText("Nytt meddelande")).toBeTruthy();
    expect(screen.getByText("Till")).toBeTruthy();
    expect(screen.getByText("Ämne")).toBeTruthy();
    expect(screen.getByPlaceholderText("Mottagare")).toBeTruthy();
    expect(screen.getByPlaceholderText("Skriv ditt meddelande…")).toBeTruthy();
    expect(screen.getByText("Skicka")).toBeTruthy();
    expect(screen.getByText("Släng")).toBeTruthy();
    expect(screen.getByTitle("Bifoga filer")).toBeTruthy();
    expect(screen.getByTitle("Spara utkast (Ctrl+S)")).toBeTruthy();
    // Cc and Bcc buttons
    expect(screen.getByText("Kopia")).toBeTruthy();
    expect(screen.getByText("Dold kopia")).toBeTruthy();
  });

  it("titles a reply and a forward", () => {
    composeState.mode = "reply";
    const { unmount } = renderWithIntl(<ComposeDialog />, { locale: "sv" });
    expect(screen.getByText("Svara")).toBeTruthy();
    unmount();
    composeState.mode = "forward";
    renderWithIntl(<ComposeDialog />, { locale: "sv" });
    expect(screen.getByText("Vidarebefordra")).toBeTruthy();
    composeState.mode = "new";
  });

  it("asks before discarding and before sending without an attachment", () => {
    renderWithIntl(
      <>
        <DiscardAlertDialog open onOpenChange={() => {}} onConfirm={() => {}} />
        <AttachmentReminderDialog open onOpenChange={() => {}} onConfirm={() => {}} />
      </>,
      { locale: "sv" },
    );
    expect(screen.getByText("Släng ändringarna?")).toBeTruthy();
    expect(screen.getByText("Ingen bilaga")).toBeTruthy();
    expect(screen.getByText("Skicka ändå")).toBeTruthy();
    expect(screen.getByText("Gå tillbaka")).toBeTruthy();
  });

  it("offers send-later times in Swedish", () => {
    renderWithIntl(<SendLaterMenu onPick={() => {}} />, { locale: "sv" });
    fireEvent.click(screen.getByLabelText("Skicka senare"));
    expect(screen.getByText("I morgon 08:00")).toBeTruthy();
    expect(screen.getByText("Måndag 08:00")).toBeTruthy();
    expect(screen.getByText("Om 1 timme")).toBeTruthy();
    expect(screen.getByText("Välj datum och tid…")).toBeTruthy();
  });
});
