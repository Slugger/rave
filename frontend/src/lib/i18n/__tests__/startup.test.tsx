import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";

/**
 * Before sign-in there is no account setting: the login page starts in the
 * language remembered on this device (rav-language), else the browser's, and
 * draws nothing until that language's texts have loaded (no English flash).
 */
async function freshRuntime() {
  vi.resetModules();
  return import("@/lib/i18n/runtime");
}

function stubBrowserLanguages(languages: string[]) {
  vi.spyOn(navigator, "languages", "get").mockReturnValue(languages);
}

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

describe("language at start-up", () => {
  it("follows the browser when nothing is remembered", async () => {
    stubBrowserLanguages(["sv-SE", "en-US"]);
    const runtime = await freshRuntime();
    expect(runtime.getI18nState()).toMatchObject({ pref: "auto", locale: "en", ready: false });
    await vi.waitFor(() => expect(runtime.getI18nState().ready).toBe(true));
    expect(runtime.getI18nState().locale).toBe("sv");
    expect(runtime.translate("auth")("signIn")).toBe("Logga in");
  });

  it("uses the language remembered on this device over the browser's", async () => {
    stubBrowserLanguages(["en-US"]);
    localStorage.setItem("rav-language", "sv");
    const runtime = await freshRuntime();
    await vi.waitFor(() => expect(runtime.getI18nState().ready).toBe(true));
    expect(runtime.getI18nState()).toMatchObject({ pref: "sv", locale: "sv" });
  });

  it("starts in English at once for an English browser", async () => {
    stubBrowserLanguages(["en-GB"]);
    const runtime = await freshRuntime();
    expect(runtime.getI18nState()).toMatchObject({ locale: "en", ready: true });
  });
});

describe("I18nProvider", () => {
  it("draws nothing while the language's texts load", async () => {
    vi.doMock("@/lib/i18n/useLanguage", () => ({
      useI18nState: () => ({ pref: "sv", locale: "sv", messages: {}, ready: false }),
    }));
    vi.resetModules();
    const { I18nProvider } = await import("@/components/I18nProvider");
    const { container } = render(
      <I18nProvider>
        <p>Sign in</p>
      </I18nProvider>,
    );
    expect(container.textContent).toBe("");
    vi.doUnmock("@/lib/i18n/useLanguage");
  });
});
