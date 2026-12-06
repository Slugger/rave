import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { searchSettings, type SettingsRequirement } from "@/lib/settingsRegistry";
import { RELEASES_URL } from "../StatusSettings";
import {
  AboutSettings,
  DOCS_URL,
  ISSUES_URL,
  LICENSE_URL,
  PRIVACY_URL,
  REPO_URL,
  SPONSOR_URL,
  releaseTagUrl,
} from "../AboutSettings";

const h = vi.hoisted(() => ({ native: false, status: { version: "0.7.1" } as { version: string } | undefined }));

vi.mock("@/hooks/useStatus", () => ({ useServerStatus: () => ({ data: h.status }) }));
vi.mock("@/lib/nativeBridge", () => ({ isNativeApp: () => h.native }));

describe("AboutSettings", () => {
  beforeEach(() => {
    h.native = false;
    h.status = { version: "0.7.1" };
  });

  it("shows the server version with a link to its release", () => {
    render(<AboutSettings />);
    expect(screen.getByText(/Version 0\.7\.1/)).toBeDefined();
    expect(releaseTagUrl("0.7.1")).toBe(`${RELEASES_URL}/tag/v0.7.1`);
    expect(screen.getByText("Release notes for 0.7.1")).toBeDefined();
    const links = screen.getAllByRole("link").map((a) => a.getAttribute("href"));
    expect(links).toContain(`${RELEASES_URL}/tag/v0.7.1`);
    expect(links).toContain(RELEASES_URL);
  });

  it("links to docs, issues, source, license and privacy, all in a new tab", () => {
    render(<AboutSettings />);
    const links = screen.getAllByRole("link");
    const hrefs = links.map((a) => a.getAttribute("href"));
    for (const url of [DOCS_URL, ISSUES_URL, REPO_URL, LICENSE_URL, PRIVACY_URL, "https://github.com/naust-mail/rav", "https://github.com/c0h1b4/oxi"]) {
      expect(hrefs).toContain(url);
    }
    for (const a of links) {
      expect(a.getAttribute("target")).toBe("_blank");
      expect(a.getAttribute("rel")).toBe("noopener noreferrer");
    }
    expect(screen.getByText("Star Rave on GitHub")).toBeDefined();
    expect(screen.getByText(/MIT licensed/)).toBeDefined();
    expect(screen.getByText("For the Android app and the push relay")).toBeDefined();
  });

  it("offers Sponsor in the browser", () => {
    render(<AboutSettings />);
    expect(screen.getByText("Sponsor")).toBeDefined();
    expect(screen.getAllByRole("link").map((a) => a.getAttribute("href"))).toContain(SPONSOR_URL);
  });

  it("leaves Sponsor out in the Android app (Google Play payments policy)", () => {
    h.native = true;
    render(<AboutSettings />);
    expect(screen.queryByText("Sponsor")).toBeNull();
    expect(screen.getAllByRole("link").map((a) => a.getAttribute("href"))).not.toContain(SPONSOR_URL);
  });

  it("is found by search, Sponsor only outside the app", () => {
    const browser = () => true;
    const app = (r: SettingsRequirement) => r !== "browser";
    expect(searchSettings("about", browser)[0]?.key).toBe("about");
    expect(searchSettings("donate", browser).map((e) => e.key)).toContain("sponsor");
    expect(searchSettings("donate", app)).toEqual([]);
    expect(searchSettings("license", browser)[0]?.key).toBe("license");
    expect(searchSettings("star", browser).map((e) => e.key)).toContain("about");
  });
});
