import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { DemoBanner } from "../DemoBanner";

function stubHealth(capabilities: string[]) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify({ status: "ok", capabilities }), { headers: { "content-type": "application/json" } })),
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
  });

  it("shows nothing elsewhere", async () => {
    stubHealth(["pgp"]);
    const { container } = renderBanner();
    await new Promise((r) => setTimeout(r, 20));
    expect(container.textContent).toBe("");
    expect(document.documentElement.style.getPropertyValue("--demo-banner-h")).toBe("");
  });
});
