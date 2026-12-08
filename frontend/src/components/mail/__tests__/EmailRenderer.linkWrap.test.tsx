import { render } from "@testing-library/react";
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@/stores/useUiStore", () => ({
  useUiStore: (selector: (state: unknown) => unknown) => selector({ theme: "light", effectiveAnimationMode: "off" }),
}));

vi.mock("@/hooks/usePgp", () => ({
  useServerCapability: () => false,
}));

import { EmailRenderer, isUnbrokenLinkText, LONG_LINK_ATTR } from "../EmailRenderer";

describe("EmailRenderer: how links wrap", () => {
  beforeAll(() => {
    if (!window.matchMedia) {
      Object.defineProperty(window, "matchMedia", {
        writable: true,
        value: vi.fn().mockImplementation(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
      });
    }
  });

  it("wraps link text at spaces, and only a long unbroken address anywhere", () => {
    const { container } = render(<EmailRenderer html={'<a href="https://example.com/show">Alan Jackson\'s Last Show</a>'} text={null} />);
    const doc = container.querySelector("iframe")?.getAttribute("srcdoc") ?? "";
    expect(doc).toContain("a { overflow-wrap: break-word; }");
    expect(doc).toContain(`a[${LONG_LINK_ATTR}] { overflow-wrap: anywhere; }`);
    expect(doc).not.toContain("break-all");
  });

  it("marks only link texts without a space to wrap at", () => {
    expect(isUnbrokenLinkText("Alan Jackson's Last Show")).toBe(false);
    expect(isUnbrokenLinkText("Read more")).toBe(false);
    expect(isUnbrokenLinkText(" https://example.com/a/very/long/path?with=query&and=more ")).toBe(true);
  });
});
