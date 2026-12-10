import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ZoomableImage } from "../ZoomableImage";

const zoom = () => Number(screen.getByTestId("zoomable-image").getAttribute("data-zoom"));

describe("ZoomableImage", () => {
  it("double click zooms in and back to fit; the wheel zooms too", () => {
    render(<ZoomableImage src="/a.jpg" alt="a" />);
    const box = screen.getByTestId("zoomable-image");
    expect(zoom()).toBe(1);
    fireEvent.doubleClick(box, { clientX: 10, clientY: 10 });
    expect(zoom()).toBe(2.5);
    fireEvent.doubleClick(box, { clientX: 10, clientY: 10 });
    expect(zoom()).toBe(1);
    fireEvent.wheel(box, { deltaY: -300, clientX: 0, clientY: 0 });
    expect(zoom()).toBeGreaterThan(1);
    fireEvent.wheel(box, { deltaY: 5000 });
    expect(zoom()).toBe(1);
  });

  it("pinches with two fingers", () => {
    render(<ZoomableImage src="/a.jpg" alt="a" />);
    const box = screen.getByTestId("zoomable-image");
    fireEvent.pointerDown(box, { pointerId: 1, pointerType: "touch", clientX: 100, clientY: 100 });
    fireEvent.pointerDown(box, { pointerId: 2, pointerType: "touch", clientX: 200, clientY: 100 });
    fireEvent.pointerMove(box, { pointerId: 2, pointerType: "touch", clientX: 300, clientY: 100 });
    expect(zoom()).toBe(2);
    fireEvent.pointerUp(box, { pointerId: 2, pointerType: "touch" });
    fireEvent.pointerUp(box, { pointerId: 1, pointerType: "touch" });
    expect(zoom()).toBe(2);
  });

  it("a click beside the picture closes the viewer only at fit size, and a new picture starts at fit", () => {
    const close = vi.fn();
    const { rerender } = render(<ZoomableImage src="/a.jpg" alt="a" onBackgroundClick={close} />);
    const box = screen.getByTestId("zoomable-image");
    fireEvent.doubleClick(box);
    fireEvent.pointerDown(box, { pointerId: 5, pointerType: "mouse" });
    fireEvent.pointerUp(box, { pointerId: 5, pointerType: "mouse" });
    fireEvent.click(box);
    expect(close).not.toHaveBeenCalled();
    rerender(<ZoomableImage src="/b.jpg" alt="b" onBackgroundClick={close} />);
    expect(zoom()).toBe(1);
    // A press on the picture itself does not close, one beside it does.
    fireEvent.pointerDown(screen.getByAltText("b"), { pointerId: 6, pointerType: "mouse" });
    fireEvent.pointerUp(box, { pointerId: 6, pointerType: "mouse" });
    fireEvent.click(box);
    expect(close).not.toHaveBeenCalled();
    fireEvent.pointerDown(box, { pointerId: 7, pointerType: "mouse" });
    fireEvent.pointerUp(box, { pointerId: 7, pointerType: "mouse" });
    fireEvent.click(box);
    expect(close).toHaveBeenCalledTimes(1);
  });
});
