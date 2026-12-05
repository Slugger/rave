import { create } from "zustand";

/**
 * The setting a search result (or a link inside Settings) points at, for a
 * tab that hides rows until asked: Accounts opens the collapsed card that
 * holds the target before it is scrolled to. `seq` changes on every request,
 * so the same target asked for again opens its card again.
 */
interface SettingsTargetState {
  id: string | null;
  seq: number;
  request: (id: string) => void;
  /** Handled: forget it (asking again still works, by `seq`). */
  clear: () => void;
}

export const useSettingsTarget = create<SettingsTargetState>((set) => ({
  id: null,
  seq: 0,
  request: (id) => set((s) => ({ id, seq: s.seq + 1 })),
  clear: () => set({ id: null }),
}));

/**
 * Point at a row on the open tab: its card opens, then it is scrolled to and
 * flashed once it is drawn (tried for about three seconds).
 */
export function focusSettingsTarget(id: string, smooth = true): void {
  useSettingsTarget.getState().request(id);
  let tries = 0;
  const find = () => {
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView?.({ block: "center", behavior: smooth ? "smooth" : "auto" });
      el.classList.remove("settings-flash");
      void el.offsetWidth;
      el.classList.add("settings-flash");
      el.addEventListener("animationend", () => el.classList.remove("settings-flash"), { once: true });
    } else if (++tries < 60) {
      setTimeout(find, 50);
    }
  };
  setTimeout(find, 0);
}
