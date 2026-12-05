import { describe, expect, it } from "vitest";
import { accountShortName } from "../model";

describe("accountShortName", () => {
  it("uses the name the user gave", () => {
    expect(accountShortName({ name: "Work", username: "anna@work.example" })).toBe("Work");
  });
  it("names Gmail and Outlook, else the domain", () => {
    expect(accountShortName({ name: "anna@gmail.com", username: "anna@gmail.com" })).toBe("Gmail");
    expect(accountShortName({ name: "anna@outlook.com", username: "anna@outlook.com" })).toBe("Outlook");
    expect(accountShortName({ name: "anna@company.example", username: "anna@company.example", auth: "google" })).toBe("company.example");
  });
});
