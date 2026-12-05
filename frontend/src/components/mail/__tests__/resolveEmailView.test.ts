import { describe, expect, it } from "vitest";
import { resolveEmailView } from "../EmailRenderer";

describe("resolveEmailView (automatic email theme)", () => {
  it("shows mail designed for a light background light, also in the dark theme", () => {
    expect(resolveEmailView("auto", "light", false, "dark")).toBe("light");
    expect(resolveEmailView("auto", "dark", false, "light")).toBe("dark");
  });
  it("lets text-only and adaptive mail follow the app", () => {
    expect(resolveEmailView("auto", "transparent", false, "dark")).toBe("dark");
    expect(resolveEmailView("auto", "adaptive", false, "dark")).toBe("dark");
    expect(resolveEmailView("auto", null, false, "system")).toBe("system");
  });
  it("inverts light mail as before when the user asks to darken it", () => {
    expect(resolveEmailView("auto", "light", true, "dark")).toBe("dark");
  });
  it("keeps Light and Dark in the reader as forced choices", () => {
    expect(resolveEmailView("dark", "light", false, "light")).toBe("dark");
    expect(resolveEmailView("light", "transparent", true, "dark")).toBe("light");
  });
});
