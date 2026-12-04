import { act, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { RichTextEditor } from "../RichTextEditor";
import { injectSignature } from "@/stores/useComposeStore";
import { fillPlaceholders, firstRecipientName, templateBodyFromCompose } from "@/lib/templates";
import type { Template } from "@/hooks/useTemplates";

const { apiGet, apiPost } = vi.hoisted(() => ({ apiGet: vi.fn(), apiPost: vi.fn() }));
vi.mock("@/lib/api", () => ({ apiGet, apiPost, apiPut: vi.fn(), apiDelete: vi.fn() }));

const TEMPLATES: Template[] = [
  { id: 1, name: "Order thanks", subject: "Your order", body_html: "<p>Hi {first_name}, thanks for your order.</p>" },
  { id: 2, name: "No subject", subject: "", body_html: "<p>Short answer.</p>" },
];

// jsdom has no layout; ProseMirror asks for rects when scrolling the cursor into view.
beforeAll(() => {
  const noRects = () => [] as unknown as DOMRectList;
  Range.prototype.getClientRects = noRects;
  Range.prototype.getBoundingClientRect = () => new DOMRect();
  Element.prototype.getClientRects = noRects;
});

beforeEach(() => {
  apiGet.mockReset().mockResolvedValue(TEMPLATES);
  apiPost.mockReset().mockImplementation(async (_path: string, t: Omit<Template, "id">) => [...TEMPLATES, { id: 3, ...t }]);
});

/** The editor as in ComposeDialog: body, subject and To held outside it. */
function renderCompose({ body = "", subject = "", to = "" } = {}) {
  const state = { body, subject };
  function Harness() {
    const [b, setB] = useState(body);
    const [s, setS] = useState(subject);
    state.body = b;
    state.subject = s;
    return <RichTextEditor content={b} onChange={setB} templates={{ to, subject: s, onSubject: setS }} />;
  }
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <Harness />
    </QueryClientProvider>,
  );
  return state;
}

async function openMenu() {
  await act(async () => {
    fireEvent.mouseDown(screen.getByTitle("Templates"));
  });
}

describe("templates in the compose editor", () => {
  it("inserts the picked template with the recipient's first name and fills an empty subject", async () => {
    const compose = renderCompose({ to: "Anna Svensson <anna@example.com>" });
    await openMenu();
    await act(async () => {
      fireEvent.mouseDown(await screen.findByRole("menuitem", { name: "Order thanks" }));
    });

    expect(compose.body).toContain("Hi Anna, thanks for your order.");
    expect(compose.subject).toBe("Your order");
    expect(screen.queryByRole("dialog", { name: "Templates" })).toBeNull();
  });

  it("keeps a subject that is already written and the placeholder when the name is unknown", async () => {
    const compose = renderCompose({ subject: "Re: question", to: "anna@example.com" });
    await openMenu();
    await act(async () => {
      fireEvent.mouseDown(await screen.findByRole("menuitem", { name: "Order thanks" }));
    });

    expect(compose.body).toContain("Hi {first_name}, thanks");
    expect(compose.subject).toBe("Re: question");
  });

  it("saves the body without the signature, with the subject, under a name", async () => {
    renderCompose({ body: injectSignature("<p>Kind words</p>", "<p>Sig</p>"), subject: "Hello" });
    await openMenu();
    await act(async () => {
      fireEvent.mouseDown(screen.getByText("Save as template…"));
    });
    fireEvent.change(screen.getByLabelText("Template name"), { target: { value: "Kind" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    });

    expect(apiPost).toHaveBeenCalledTimes(1);
    const [path, saved] = apiPost.mock.calls[0];
    expect(path).toBe("/templates");
    expect(saved.name).toBe("Kind");
    expect(saved.subject).toBe("Hello");
    expect(saved.body_html).toContain("Kind words");
    expect(saved.body_html).not.toContain("Sig");
  });
});

describe("template placeholders", () => {
  it("reads the first recipient's name", () => {
    expect(firstRecipientName('"Anna Svensson" <anna@example.com>, bo@example.com')).toBe("Anna Svensson");
    expect(firstRecipientName("Anna <anna@example.com>")).toBe("Anna");
    expect(firstRecipientName("anna@example.com")).toBeNull();
    expect(firstRecipientName("")).toBeNull();
  });

  it("fills {name} and {first_name}, escaped", () => {
    expect(fillPlaceholders("<p>{first_name} / {name}</p>", "Anna <Svensson> <a@b.se>")).toBe(
      "<p>{first_name} / {name}</p>",
    );
    expect(fillPlaceholders("<p>{first_name} / {name}</p>", "Bo & Co Ab <a@b.se>")).toBe(
      "<p>Bo / Bo &amp; Co Ab</p>",
    );
  });

  it("leaves out images uploaded to the draft", () => {
    const { html, droppedImages } = templateBodyFromCompose(
      '<p>a<img src="/rav/api/drafts/x1/attachments/7/content?account_id=1"><img src="data:image/png;base64,AA"></p>',
    );
    expect(droppedImages).toBe(true);
    expect(html).toBe('<p>a<img src="data:image/png;base64,AA"></p>');
  });
});
