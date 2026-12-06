import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Highlighted } from "../Highlighted";

describe("Highlighted", () => {
  it("marks the ranges", () => {
    const { container } = render(<Highlighted text="Smörgås och kaffe" ranges={[[0, 7], [12, 17]]} />);
    const marks = [...container.querySelectorAll("mark.search-hit")].map((m) => m.textContent);
    expect(marks).toEqual(["Smörgås", "kaffe"]);
    expect(container.textContent).toBe("Smörgås och kaffe");
  });

  it("never turns the text into markup", () => {
    const text = '<img src=x onerror="alert(1)"> <b>bold</b> &amp;';
    const { container } = render(<Highlighted text={text} ranges={[[0, 30], [34, 38]]} />);
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("b")).toBeNull();
    expect(container.textContent).toBe(text);
    expect(container.querySelectorAll("mark")).toHaveLength(2);
  });

  it("merges overlapping ranges into one mark", () => {
    const { container } = render(<Highlighted text="in New York" ranges={[[7, 11], [3, 11], [3, 6]]} />);
    expect([...container.querySelectorAll("mark")].map((m) => m.textContent)).toEqual(["New York"]);
  });

  it("shows plain text without ranges", () => {
    const { container } = render(<Highlighted text="plain" />);
    expect(container.querySelector("mark")).toBeNull();
    expect(container.textContent).toBe("plain");
  });
});

describe("LinkifiedText with search terms", () => {
  it("marks terms in the text but leaves links whole", async () => {
    const { LinkifiedText } = await import("../LinkifiedText");
    const { searchTermPattern } = await import("@/lib/highlight");
    const { container } = render(
      <LinkifiedText text="The invoice: https://example.com/invoice <b>invoice</b>" highlight={searchTermPattern("invoice")} />,
    );
    expect([...container.querySelectorAll("mark")].map((m) => m.textContent)).toEqual(["invoice", "invoice"]);
    expect(container.querySelector("a")?.textContent).toBe("https://example.com/invoice");
    expect(container.querySelector("b")).toBeNull();
  });
});
