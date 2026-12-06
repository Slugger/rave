import { afterEach, describe, expect, it, vi } from "vitest";

const toastError = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({ toast: { error: toastError } }));

import {
  NATIVE_PRINT_MAX_CHARS,
  PRINT_IFRAME_SANDBOX,
  buildPrintFrameDocument,
  escapeHtml,
  openPrintWindow,
  printEmail,
} from "../print-email";
import { installFakeBridge, type FakeBridge } from "@/test/fakeNativeBridge";

describe("print-email", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    toastError.mockReset();
    document.getElementById("rave-print-frame")?.remove();
  });

  it("escapes the plain-text fallback", () => {
    const doc = buildPrintFrameDocument({
      subject: "",
      html: null,
      text: `</pre><script>alert("text")</script>`,
    });

    expect(doc).toContain("&lt;/pre&gt;");
    expect(doc).not.toContain("</pre><script>");
  });

  it("lets inline images load from Rav's own /api/inline route", () => {
    const doc = buildPrintFrameDocument({
      subject: "",
      html: `<img src="/api/inline/0123456789abcdef0123456789abcdef/0/a.png">`,
      text: null,
    });
    expect(doc).toContain(`img-src ${window.location.origin} data:`);
  });

  it("escapes HTML special characters", () => {
    expect(escapeHtml(`<>&"'`)).toBe("&lt;&gt;&amp;&quot;&#39;");
  });

  it("strips meta refresh from HTML email", () => {
    const doc = buildPrintFrameDocument({
      subject: "",
      html: `<meta http-equiv="refresh" content="0;url=https://example.com"><p>Hello</p>`,
      text: null,
    });

    expect(doc).not.toContain("http-equiv=\"refresh\"");
    expect(doc).toContain("<p>Hello</p>");
  });

  it("keeps HTML email in a sandboxed iframe, never in the outer document", () => {
    const printDocument = document.implementation.createHTMLDocument("print");
    const fakeWindow = {
      document: printDocument,
      focus: vi.fn(),
      print: vi.fn(),
    } as unknown as Window;

    vi.spyOn(window, "open").mockReturnValue(fakeWindow);

    const opened = openPrintWindow({
      subject: `</title><script>alert("subject")</script>`,
      html: `<p>Hello</p><script>alert("body")</script>`,
      text: null,
    });

    expect(opened).toBe(true);
    expect(printDocument.title).toBe(
      `</title><script>alert("subject")</script>`,
    );
    expect(printDocument.querySelector("script")).toBeNull();

    const frame = printDocument.querySelector("iframe");
    expect(frame).not.toBeNull();
    expect(frame?.getAttribute("sandbox")).toBe(PRINT_IFRAME_SANDBOX);
    expect(frame?.getAttribute("sandbox")).not.toContain("allow-scripts");
    expect(frame?.srcdoc).toContain(`alert("body")`);
  });

  it("reports a blocked popup", () => {
    vi.spyOn(window, "open").mockReturnValue(null);

    expect(
      openPrintWindow({ subject: "Hi", html: "<p>Hi</p>", text: null }),
    ).toBe(false);
  });

  it("strips remote resources unless the user allowed them", () => {
    const html = `<p>Hi</p><img src="https://tracker.example.com/p.png"><img src="/api/inline/0123456789abcdef0123456789abcdef/0/a.png">`;
    const blocked = buildPrintFrameDocument({ subject: "", html, text: null });
    expect(blocked).not.toMatch(/\ssrc="https:/);
    expect(blocked).toContain(`/api/inline/0123456789abcdef0123456789abcdef/0/a.png`);
    expect(blocked).not.toMatch(/img-src[^;]*https:/);

    const allowed = buildPrintFrameDocument({ subject: "", html, text: null }, { allowRemote: true });
    expect(allowed).toContain(`src="https://tracker.example.com/p.png"`);
    expect(allowed).toMatch(/img-src[^;]* https: http:;/);

    // With the image proxy on, nothing loads from other hosts directly.
    const proxied = buildPrintFrameDocument({ subject: "", html, text: null }, { allowRemote: true, imageProxy: true });
    expect(proxied).not.toMatch(/img-src[^;]*https:/);
  });
});

describe("printing in the Android app", () => {
  let bridge: FakeBridge | null = null;

  afterEach(() => {
    bridge?.remove();
    bridge = null;
    vi.restoreAllMocks();
    toastError.mockReset();
  });

  it("sends the sandboxed print document to the app instead of opening a window", () => {
    bridge = installFakeBridge();
    const open = vi.spyOn(window, "open");
    const email = { subject: "Quarterly report", html: `<p>Hello</p><img src="https://cdn.example.com/x.png">`, text: null };

    expect(printEmail(email)).toBe("app");

    expect(open).not.toHaveBeenCalled();
    expect(document.getElementById("rave-print-frame")).toBeNull();
    expect(bridge.sent).toEqual([{ type: "print", title: "Quarterly report", html: buildPrintFrameDocument(email) }]);
    const html = String(bridge.sent[0].html);
    expect(html).toContain("Content-Security-Policy");
    expect(html).toContain("<p>Hello</p>");
    expect(html).not.toMatch(/\ssrc="https:/);
  });

  it("says a message too large for the bridge cannot be printed", () => {
    bridge = installFakeBridge();
    const open = vi.spyOn(window, "open");
    const big = "x".repeat(NATIVE_PRINT_MAX_CHARS);

    expect(printEmail({ subject: "Big", html: `<p>${big}</p>`, text: null })).toBe("too-large");

    expect(bridge.sent).toEqual([]);
    expect(open).not.toHaveBeenCalled();
    expect(toastError).toHaveBeenCalledWith("This message is too large to print in the app");
  });
});

describe("printing in a browser", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    document.getElementById("rave-print-frame")?.remove();
  });

  it("falls back to a hidden sandboxed frame when the popup is blocked", () => {
    vi.spyOn(window, "open").mockReturnValue(null);

    expect(printEmail({ subject: "Hi", html: "<p>Hi</p><script>alert(1)</script>", text: null })).toBe("frame");

    const frame = document.getElementById("rave-print-frame") as HTMLIFrameElement | null;
    expect(frame).not.toBeNull();
    expect(frame?.getAttribute("sandbox")).toBe(PRINT_IFRAME_SANDBOX);
    expect(frame?.srcdoc).toContain("<p>Hi</p>");
    expect(document.body.querySelector(":scope > script")).toBeNull();
  });

  it("uses the popup window on desktop", () => {
    const printDocument = document.implementation.createHTMLDocument("print");
    vi.spyOn(window, "open").mockReturnValue({ document: printDocument, focus: vi.fn(), print: vi.fn() } as unknown as Window);

    expect(printEmail({ subject: "Hi", html: "<p>Hi</p>", text: null })).toBe("window");
    expect(document.getElementById("rave-print-frame")).toBeNull();
  });
});
