import { fireEvent, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithIntl } from "@/test/intl";
import { setDateFormat } from "@/lib/dateLocale";
import { DateTimeField } from "../DateTimeField";

describe("DateTimeField with the ISO date format", () => {
  beforeEach(() => {
    localStorage.clear();
    setDateFormat("iso");
  });

  it("shows and takes the date as YYYY-MM-DD", () => {
    const onChange = vi.fn();
    renderWithIntl(<DateTimeField id="d" dateOnly value="2026-12-08" onChange={onChange} ariaLabel="Due" />);
    const field = screen.getByLabelText("Due") as HTMLInputElement;
    expect(field.type).toBe("text");
    expect(field.value).toBe("2026-12-08");
    fireEvent.change(field, { target: { value: "2026-12-24" } });
    expect(onChange).toHaveBeenLastCalledWith("2026-12-24");
  });

  it("clears an optional date, keeps a required one", () => {
    const optional = vi.fn();
    const { unmount } = renderWithIntl(<DateTimeField dateOnly value="2026-12-08" onChange={optional} ariaLabel="Due" />);
    fireEvent.change(screen.getByLabelText("Due"), { target: { value: "" } });
    expect(optional).toHaveBeenLastCalledWith("");
    unmount();

    const required = vi.fn();
    renderWithIntl(<DateTimeField dateOnly required value="2026-12-08" onChange={required} ariaLabel="Ends" />);
    fireEvent.change(screen.getByLabelText("Ends"), { target: { value: "" } });
    expect(required).not.toHaveBeenCalled();
  });

  it("can be disabled", () => {
    renderWithIntl(<DateTimeField timeOnly value="09:00" onChange={vi.fn()} ariaLabel="Time" disabled />);
    expect((screen.getByLabelText("Time") as HTMLInputElement).disabled).toBe(true);
  });
});
