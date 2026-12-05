import { describe, expect, it } from "vitest";
import { mailtoFromSearch, parseMailto, textToHtml } from "../mailto";

describe("parseMailto", () => {
  it("reads addresses, subject and body", () => {
    expect(parseMailto("mailto:anna@example.com,bob@example.com?cc=c@example.com&subject=Hej%20d%C3%A5&body=Rad%201%0ARad+2")).toEqual({
      to: "anna@example.com, bob@example.com",
      cc: "c@example.com",
      bcc: "",
      subject: "Hej då",
      body: "Rad 1\nRad+2",
    });
  });
  it("adds a to= field to the addresses and reads keys in any case", () => {
    expect(parseMailto("MAILTO:?To=anna@example.com&SUBJECT=x")).toMatchObject({ to: "anna@example.com", subject: "x" });
  });
  it("is null for other links", () => {
    expect(parseMailto("https://example.com")).toBeNull();
  });
});

describe("mailtoFromSearch", () => {
  it("decodes the link the browser escaped", () => {
    expect(mailtoFromSearch("?mailto=mailto%3Aanna%40example.com%3Fsubject%3DHej%2520d%25C3%25A5")).toBe("mailto:anna@example.com?subject=Hej%20d%C3%A5");
  });
  it("keeps an unescaped link whole, with its own ? and &", () => {
    expect(mailtoFromSearch("?mailto=mailto:anna@example.com?subject=a&body=b")).toBe("mailto:anna@example.com?subject=a&body=b");
  });
  it("is null without one", () => {
    expect(mailtoFromSearch("?folder=INBOX")).toBeNull();
  });
});

describe("textToHtml", () => {
  it("escapes and keeps lines", () => {
    expect(textToHtml("a<b\nc\n\nd")).toBe("<p>a&lt;b<br>c</p><p>d</p>");
  });
});
