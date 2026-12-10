import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MessageBody } from "../MessageBody";

describe("MessageBody", () => {
  it("links web addresses in plain bodies, leaving sentence punctuation out", () => {
    render(<MessageBody body={"See https://example.com/a?b=1. And (https://example.org/wiki/Foo_(bar))"} />);
    const links = screen.getAllByRole("link");
    expect(links.map((a) => a.getAttribute("href"))).toEqual(["https://example.com/a?b=1", "https://example.org/wiki/Foo_(bar)"]);
    expect(links[0].getAttribute("rel")).toBe("noopener noreferrer");
    expect(document.body.textContent).toContain("b=1. And (");
  });

  it("leaves text without addresses alone", () => {
    render(<MessageBody body="no links here" />);
    expect(screen.queryByRole("link")).toBeNull();
  });
});
