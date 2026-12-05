import { describe, expect, it } from "vitest";
import { cleanRecipient } from "../recipients";

describe("cleanRecipient", () => {
  it("turns a mailto link into the address", () => {
    expect(cleanRecipient("mailto:anna@example.com")).toBe("anna@example.com");
    expect(cleanRecipient(" MAILTO:anna@example.com?subject=Hej ")).toBe("anna@example.com");
    expect(cleanRecipient("mailto:anna%2Bnews@example.com")).toBe("anna+news@example.com");
    expect(cleanRecipient("Anna <mailto:anna@example.com>")).toBe("Anna <anna@example.com>");
  });

  it("leaves ordinary recipients alone", () => {
    expect(cleanRecipient("Anna <anna@example.com>")).toBe("Anna <anna@example.com>");
    expect(cleanRecipient("  anna@example.com ")).toBe("anna@example.com");
  });
});
