import { describe, expect, it } from "vitest";
import { useComposeStore } from "../useComposeStore";

const draft = {
  id: "11111111-2222-4333-8444-555555555555",
  to: "bob@example.com",
  cc: "",
  bcc: "",
  subject: "Re: Budget",
  body: "Here they are.",
  inReplyTo: "<budget@example.com>",
  references: null,
  attachments: [],
};

describe("reopening a draft", () => {
  // A draft written from another identity (by the user or an AI agent) keeps
  // its From: compose picks the identity with that address (ComposeDialog).
  it("remembers the draft's From until compose has picked the identity", () => {
    useComposeStore.getState().openDraft({ ...draft, fromAddress: "support@example.com" });
    expect(useComposeStore.getState().draftFrom).toBe("support@example.com");
    expect(useComposeStore.getState().fromIdentityId).toBeNull();
    useComposeStore.getState().openCompose();
    expect(useComposeStore.getState().draftFrom).toBeNull();
    useComposeStore.getState().openDraft(draft);
    expect(useComposeStore.getState().draftFrom).toBeNull();
  });
});
