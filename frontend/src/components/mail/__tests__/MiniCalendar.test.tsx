import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MiniCalendar } from "../MiniCalendar";

describe("MiniCalendar", () => {
  it("jumps via months and years and picks a day", () => {
    const onPick = vi.fn();
    render(<MiniCalendar selected="2026-12-04" onPick={onPick} />);
    fireEvent.mouseDown(screen.getByTitle("Choose month"));
    fireEvent.mouseDown(screen.getByTitle("Choose year"));
    fireEvent.mouseDown(screen.getByText("2024"));
    // Back in the month view of 2024: pick March.
    fireEvent.mouseDown(screen.getAllByRole("button").find((b) => /mar/i.test(b.textContent ?? ""))!);
    fireEvent.mouseDown(screen.getByText("15"));
    expect(onPick).toHaveBeenCalledWith("2024-03-15");
  });
});
