import { describe, expect, it } from "vitest";
import { avatarColor, avatarInitial } from "../avatar";

describe("avatar", () => {
  it("takes the first letter of the name, else the address", () => {
    expect(avatarInitial("Daniel Mulder", "d@x.se")).toBe("D");
    expect(avatarInitial('"Åsa"', "a@x.se")).toBe("Å");
    expect(avatarInitial("", "no-reply@vultr.com")).toBe("N");
    expect(avatarInitial("", "")).toBe("?");
  });

  it("gives a sender the same colour every time", () => {
    expect(avatarColor("a@x.se")).toBe(avatarColor("A@X.se"));
    expect(avatarColor("a@x.se")).toMatch(/^hsl\(/);
  });
});
