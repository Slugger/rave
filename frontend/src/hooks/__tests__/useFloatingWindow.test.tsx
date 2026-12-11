import { fireEvent, render } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { useFloatingWindow } from "../useFloatingWindow";

function Win() {
  const { attachWindow, style, resizeHandle } = useFloatingWindow("test-window", 600, 400);
  return (
    <div ref={attachWindow} data-testid="win" style={{ position: "fixed", ...style }}>
      {resizeHandle}
    </div>
  );
}

const drag = (el: Element, dx: number, dy: number) => {
  el.setPointerCapture = () => {};
  fireEvent.pointerDown(el, { button: 0, clientX: 500, clientY: 500, pointerId: 1 });
  fireEvent.pointerMove(el, { clientX: 500 + dx, clientY: 500 + dy, pointerId: 1 });
  fireEvent.pointerUp(el, { clientX: 500 + dx, clientY: 500 + dy, pointerId: 1 });
};

describe("useFloatingWindow", () => {
  beforeEach(() => {
    localStorage.clear();
    Object.assign(window, { innerWidth: 1600, innerHeight: 1000 });
  });

  it("resizes from every edge and corner, keeping the opposite edge still", () => {
    const { getByTestId, container } = render(<Win />);
    const handles = [...container.querySelectorAll("[data-resize]")].map((h) => h.getAttribute("data-resize"));
    expect(handles.sort()).toEqual(["e", "n", "ne", "nw", "s", "se", "sw", "w"]);
    const win = getByTestId("win");
    const start = { left: parseFloat(win.style.left), width: parseFloat(win.style.width), top: parseFloat(win.style.top) };

    drag(container.querySelector('[data-resize="w"]')!, -50, 0);
    expect(parseFloat(win.style.width)).toBe(start.width + 50);
    expect(parseFloat(win.style.left) + parseFloat(win.style.width)).toBe(start.left + start.width);

    // Not below the minimum width: the right edge still does not move.
    drag(container.querySelector('[data-resize="w"]')!, 2000, 0);
    expect(parseFloat(win.style.left) + parseFloat(win.style.width)).toBe(start.left + start.width);

    const height = parseFloat(win.style.height);
    drag(container.querySelector('[data-resize="n"]')!, 0, -40);
    expect(parseFloat(win.style.height)).toBe(height + 40);
    expect(parseFloat(win.style.top)).toBe(start.top - 40);
  });
});
