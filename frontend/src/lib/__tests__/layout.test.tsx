import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getLayout, LAYOUT_BOOT_SCRIPT, subscribeLayout } from "../layout";
import { useLayout } from "@/hooks/useLayout";
import { fakeViewport, resetViewport } from "@/test/viewport";

const attr = () => document.documentElement.getAttribute("data-layout");

/** A focused text field, as when the soft keyboard is up. */
function focusField(tag: "input" | "textarea" | "div" = "input") {
  const el = document.createElement(tag);
  if (tag === "div") {
    el.setAttribute("contenteditable", "true");
    el.tabIndex = 0; // (jsdom focuses it only so)
  }
  document.body.appendChild(el);
  el.focus();
  return el;
}

afterEach(() => {
  document.body.innerHTML = "";
  vi.useRealTimers();
  vi.unstubAllGlobals();
  resetViewport();
});

describe("the layout", () => {
  it("is set on <html> and follows real resizes", () => {
    const vp = fakeViewport(691, 730); // foldable inner screen
    expect(getLayout()).toBe("compact");
    expect(attr()).toBe("compact");
    vp.resize(390, 844); // folded
    expect(getLayout()).toBe("phone");
    expect(attr()).toBe("phone");
    vp.resize(1440, 900);
    expect(getLayout()).toBe("desktop");
    expect(attr()).toBe("desktop");
  });

  it("ignores a soft keyboard that shrinks the window under a focused field", () => {
    const vp = fakeViewport(691, 730);
    const { result } = renderHook(() => useLayout());
    expect(result.current).toBe("compact");
    for (const tag of ["input", "textarea", "div"] as const) {
      const field = focusField(tag);
      act(() => vp.resize(691, 414)); // keyboard up: the phone queries match now
      expect(result.current).toBe("compact");
      expect(attr()).toBe("compact");
      act(() => vp.resize(691, 380)); // suggestion strip
      expect(result.current).toBe("compact");
      act(() => vp.resize(691, 730)); // keyboard down
      expect(result.current).toBe("compact");
      field.remove();
    }
  });

  it("takes the same shrink when nothing editable has focus", () => {
    const vp = fakeViewport(691, 730);
    const button = document.createElement("button");
    document.body.appendChild(button);
    button.focus();
    vp.resize(691, 414);
    expect(getLayout()).toBe("phone");
    expect(attr()).toBe("phone");
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    document.body.appendChild(checkbox);
    vp.resize(691, 730);
    checkbox.focus();
    vp.resize(691, 414);
    expect(getLayout()).toBe("phone");
  });

  it("follows a width change while a field has focus (fold, unfold, rotation)", () => {
    const vp = fakeViewport(691, 730);
    focusField();
    vp.resize(691, 414);
    expect(getLayout()).toBe("compact");
    vp.resize(390, 500); // folded with the keyboard up
    expect(getLayout()).toBe("phone");
    vp.resize(750, 825); // unfolded again
    expect(getLayout()).toBe("compact");
  });

  it("takes a taller window while a field has focus", () => {
    const vp = fakeViewport(750, 500); // too short: phone
    focusField();
    expect(getLayout()).toBe("phone");
    vp.resize(750, 800);
    expect(getLayout()).toBe("compact");
  });

  it("takes the shrunk size once focus has left the field", () => {
    vi.useFakeTimers();
    const vp = fakeViewport(691, 730);
    const field = focusField();
    vp.resize(691, 414);
    expect(getLayout()).toBe("compact");
    field.blur();
    expect(getLayout()).toBe("compact"); // not yet: a closing keyboard comes first
    vi.advanceTimersByTime(1000);
    expect(getLayout()).toBe("phone");
  });

  it("keeps the layout when focus moves from one field to another", () => {
    vi.useFakeTimers();
    const vp = fakeViewport(691, 730);
    const first = focusField();
    vp.resize(691, 414);
    first.blur();
    focusField("textarea");
    vi.advanceTimersByTime(1000);
    expect(getLayout()).toBe("compact");
  });

  it("keeps a phone turned sideways a phone", () => {
    const vp = fakeViewport(420, 900);
    expect(getLayout()).toBe("phone");
    vp.resize(900, 420);
    expect(getLayout()).toBe("phone");
    focusField();
    vp.resize(900, 200); // keyboard up sideways
    expect(getLayout()).toBe("phone");
    vp.resize(420, 900);
    expect(getLayout()).toBe("phone");
  });

  it("is always the desktop layout from 1024px wide", () => {
    const vp = fakeViewport(1024, 768);
    expect(getLayout()).toBe("desktop");
    vp.resize(1024, 300);
    expect(getLayout()).toBe("desktop");
    focusField();
    vp.resize(1280, 200);
    expect(getLayout()).toBe("desktop");
  });

  it("tells subscribers about changes only", () => {
    const vp = fakeViewport(691, 730);
    const listener = vi.fn();
    const unsubscribe = subscribeLayout(listener);
    vp.resize(700, 740); // still compact
    expect(listener).not.toHaveBeenCalled();
    vp.resize(390, 844);
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
    vp.resize(691, 730);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("boot script sets the attribute from the media queries", () => {
    for (const [w, h, layout] of [
      [390, 844, "phone"],
      [691, 730, "compact"],
      [1280, 800, "desktop"],
    ] as const) {
      fakeViewport(w, h);
      document.documentElement.removeAttribute("data-layout");
      new Function(LAYOUT_BOOT_SCRIPT)();
      expect(attr()).toBe(layout);
    }
  });
});
