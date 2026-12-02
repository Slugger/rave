import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useUiStore } from "@/stores/useUiStore";
import { useUrlSync } from "../useUrlSync";

const reset = () =>
  act(() => {
    const s = useUiStore.getState();
    s.setViewMode("mail");
    s.setActiveFolder("INBOX");
    s.clearSearch();
    s.setSettingsTab("display");
  });

describe("useUrlSync", () => {
  beforeEach(() => {
    reset();
    window.history.replaceState(null, "", "/mail");
  });
  afterEach(reset);

  it("restores the view from the URL on load", () => {
    window.history.replaceState(null, "", "/mail#/mail/Archive/42?q=faktura");
    renderHook(() => useUrlSync());
    const s = useUiStore.getState();
    expect(s.activeFolder).toBe("Archive");
    expect(s.selectedMessageUid).toBe(42);
    expect(s.searchQuery).toBe("faktura");
    expect(s.searchActive).toBe(true);
  });

  it("writes navigation to the URL and goes back with popstate", () => {
    renderHook(() => useUrlSync());
    expect(window.location.hash).toBe("#/mail/INBOX");

    act(() => useUiStore.getState().setActiveFolder("Receipts"));
    act(() => useUiStore.getState().selectMessage(7));
    expect(window.location.hash).toBe("#/mail/Receipts/7");

    // Back: the browser restores the previous URL and fires popstate.
    act(() => {
      window.history.replaceState(null, "", "/mail#/mail/Receipts");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(useUiStore.getState().selectedMessageUid).toBeNull();
    expect(useUiStore.getState().activeFolder).toBe("Receipts");

    act(() => {
      useUiStore.getState().setViewMode("settings");
      useUiStore.getState().setSettingsTab("filters");
    });
    expect(window.location.hash).toBe("#/settings/filters");
  });

  it("typing a search replaces the entry instead of adding steps", () => {
    renderHook(() => useUrlSync());
    act(() => {
      useUiStore.getState().setSearchQuery("fak");
      useUiStore.getState().setSearchActive(true);
    });
    const length = window.history.length;
    act(() => useUiStore.getState().setSearchQuery("faktura"));
    expect(window.location.hash).toBe("#/mail/INBOX?q=faktura");
    expect(window.history.length).toBe(length);
  });
});
