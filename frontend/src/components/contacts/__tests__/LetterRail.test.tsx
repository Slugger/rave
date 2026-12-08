import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { LetterRail } from "../LetterRail";

const LETTERS = ["#", "A", "B", "C", "D"];

function renderRail(present = ["#", "A", "C"]) {
  const onLetter = vi.fn();
  render(<LetterRail letters={LETTERS} present={new Set(present)} onLetter={onLetter} />);
  return { onLetter, rail: screen.getByRole("toolbar", { name: "Alphabet index" }) };
}

describe("LetterRail", () => {
  it("is a toolbar of letter buttons; letters without contacts are disabled", () => {
    renderRail();
    expect(screen.getByRole("button", { name: "Jump to numbers and symbols" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Jump to letter A" }).getAttribute("aria-disabled")).toBeNull();
    const b = screen.getByRole("button", { name: "Jump to letter B" });
    expect(b.getAttribute("aria-disabled")).toBe("true");
    expect(b.className).toContain("text-muted-foreground/40");
  });

  it("has one tab stop, on the first letter with contacts", () => {
    renderRail(["B", "D"]);
    const tabbable = screen.getAllByRole("button").filter((b) => b.tabIndex === 0);
    expect(tabbable.map((b) => b.textContent)).toEqual(["B"]);
  });

  it("moves between the present letters with the arrow keys, Home and End, and jumps on Enter and Space", () => {
    const { onLetter, rail } = renderRail();
    screen.getByRole("button", { name: "Jump to numbers and symbols" }).focus();
    fireEvent.keyDown(rail, { key: "ArrowDown" });
    expect(document.activeElement?.textContent).toBe("A");
    fireEvent.keyDown(rail, { key: "ArrowDown" });
    // B has no contacts: skipped.
    expect(document.activeElement?.textContent).toBe("C");
    expect(document.activeElement?.getAttribute("tabindex")).toBe("0");
    fireEvent.keyDown(rail, { key: "ArrowDown" });
    expect(document.activeElement?.textContent).toBe("C");
    fireEvent.keyDown(rail, { key: "ArrowUp" });
    expect(document.activeElement?.textContent).toBe("A");
    fireEvent.keyDown(rail, { key: "End" });
    expect(document.activeElement?.textContent).toBe("C");
    fireEvent.keyDown(rail, { key: "Home" });
    expect(document.activeElement?.textContent).toBe("#");
    expect(onLetter).not.toHaveBeenCalled();

    // A button's Enter and Space are clicks.
    fireEvent.keyDown(rail, { key: "ArrowDown" });
    fireEvent.click(document.activeElement!);
    expect(onLetter).toHaveBeenCalledWith("A");
  });

  it("does nothing for a disabled letter", () => {
    const { onLetter } = renderRail();
    fireEvent.click(screen.getByRole("button", { name: "Jump to letter B" }));
    expect(onLetter).not.toHaveBeenCalled();
  });

  it("jumps on a press, to the letter under it or the next one with contacts, and not again on the click", () => {
    const { onLetter, rail } = renderRail();
    // Five letters over 100 px: B is at 40–60 px, has none, so C.
    vi.spyOn(rail, "getBoundingClientRect").mockReturnValue({ top: 0, height: 100, bottom: 100, left: 0, right: 20, width: 20, x: 0, y: 0, toJSON: () => ({}) });
    const b = screen.getByRole("button", { name: "Jump to letter B" });
    fireEvent.pointerDown(b, { clientY: 50, pointerId: 1 });
    fireEvent.pointerUp(b, { clientY: 50, pointerId: 1 });
    fireEvent.click(b);
    expect(onLetter).toHaveBeenCalledTimes(1);
    expect(onLetter).toHaveBeenCalledWith("C");
    // Then the keyboard works again.
    fireEvent.click(screen.getByRole("button", { name: "Jump to letter A" }));
    expect(onLetter).toHaveBeenLastCalledWith("A");
  });
});
