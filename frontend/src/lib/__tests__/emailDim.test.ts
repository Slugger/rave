import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_EMAIL_DIM, getEmailDim, setEmailDim, useEmailDim } from "../emailDim";

describe("email dim level", () => {
  beforeEach(() => localStorage.clear());

  it("defaults to 85 % and keeps a chosen level on this device", () => {
    expect(getEmailDim()).toBe(DEFAULT_EMAIL_DIM);
    setEmailDim(0.7);
    expect(getEmailDim()).toBe(0.7);
  });

  it("stays within 60–100 %", () => {
    setEmailDim(0.2);
    expect(getEmailDim()).toBe(0.6);
    setEmailDim(1.5);
    expect(getEmailDim()).toBe(1);
  });

  it("updates an open message at once", () => {
    const { result } = renderHook(() => useEmailDim());
    expect(result.current).toBe(0.85);
    act(() => setEmailDim(0.75));
    expect(result.current).toBe(0.75);
  });
});
