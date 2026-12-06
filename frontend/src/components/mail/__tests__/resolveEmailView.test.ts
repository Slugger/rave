import { describe, expect, it } from "vitest";
import { resolveEmailView } from "../EmailRenderer";

describe("resolveEmailView (automatic email theme)", () => {
  it("shows mail designed for a light background light, also in the dark theme", () => {
    expect(resolveEmailView("auto", "light", "dim", "dark")).toBe("light");
    expect(resolveEmailView("auto", "dark", "dim", "light")).toBe("dark");
  });
  it("lets text-only and adaptive mail follow the app", () => {
    expect(resolveEmailView("auto", "transparent", "dim", "dark")).toBe("dark");
    expect(resolveEmailView("auto", "adaptive", "dim", "dark")).toBe("dark");
    expect(resolveEmailView("auto", null, "dim", "system")).toBe("system");
  });
  it("inverts light mail when the user chooses Make dark", () => {
    expect(resolveEmailView("auto", "light", "invert", "dark")).toBe("dark");
  });
  it("keeps Light and Dark in the reader as forced choices", () => {
    expect(resolveEmailView("dark", "light", "dim", "light")).toBe("dark");
    expect(resolveEmailView("light", "transparent", "invert", "dark")).toBe("light");
  });
});

describe("show as designed", () => {
  it("keeps light mail light, like dim (only the dimming differs)", () => {
    expect(resolveEmailView("auto", "light", "show", "dark")).toBe("light");
  });
});
