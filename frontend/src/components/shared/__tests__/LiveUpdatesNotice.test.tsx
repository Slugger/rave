import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { LiveUpdatesNotice } from "../LiveUpdatesNotice";
import { LIVE_UPDATES_DOCS_URL } from "@/lib/liveUpdates";

describe("LiveUpdatesNotice", () => {
  beforeEach(() => localStorage.clear());

  it("says live updates are off, points to the proxy guide, and stays dismissed", () => {
    const { unmount } = render(<LiveUpdatesNotice />);
    expect(screen.getByRole("status").textContent).toContain("Live updates are off");
    expect(screen.getByRole("link", { name: "reverse proxy guide" }).getAttribute("href")).toBe(LIVE_UPDATES_DOCS_URL);

    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("status")).toBeNull();
    unmount();

    // Next page load: not shown again.
    render(<LiveUpdatesNotice />);
    expect(screen.queryByRole("status")).toBeNull();
  });
});
