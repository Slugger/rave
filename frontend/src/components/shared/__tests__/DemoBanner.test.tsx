import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { DemoBanner } from "../DemoBanner";

function stubHealth(capabilities: string[], extra: Record<string, unknown> = {}) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify({ status: "ok", capabilities, ...extra }), { headers: { "content-type": "application/json" } })),
  );
}

const renderBanner = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <DemoBanner />
    </QueryClientProvider>,
  );

describe("DemoBanner", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    document.documentElement.style.removeProperty("--demo-banner-h");
  });

  it("shows the banner and moves the app below it on a demo server", async () => {
    stubHealth(["demo"]);
    renderBanner();
    const text = await screen.findByText(/made-up mail, resets every hour/);
    expect(text.closest("a")?.getAttribute("href")).toBe("privacy.html");
    expect(document.documentElement.style.getPropertyValue("--demo-banner-h")).toBe("1.5rem");
    // A shorter text for phones, in the same link.
    expect(screen.getByText("Demo · resets hourly").closest("a")?.getAttribute("href")).toBe("privacy.html");
    // No DEMO_HOME_URL: no link about Rave.
    expect(screen.queryByText("About Rave")).toBeNull();
  });

  it("links to the page about Rave in the top window", async () => {
    stubHealth(["demo"], { demo_home_url: "https://rave.example.com/" });
    renderBanner();
    const link = (await screen.findByText("About Rave")).closest("a")!;
    expect(link.getAttribute("href")).toBe("https://rave.example.com/");
    expect(link.getAttribute("target")).toBe("_top");
    expect(link.getAttribute("rel")).toBe("noopener");
    // It does not shrink away with the text.
    expect(link.className).toContain("shrink-0");
  });

  it("ignores a link that is not http(s)", async () => {
    stubHealth(["demo"], { demo_home_url: "javascript:alert(1)" });
    renderBanner();
    await screen.findByText(/made-up mail/);
    expect(screen.queryByText("About Rave")).toBeNull();
  });

  it("shows nothing elsewhere", async () => {
    stubHealth(["pgp"]);
    const { container } = renderBanner();
    await new Promise((r) => setTimeout(r, 20));
    expect(container.textContent).toBe("");
    expect(document.documentElement.style.getPropertyValue("--demo-banner-h")).toBe("");
  });
});
