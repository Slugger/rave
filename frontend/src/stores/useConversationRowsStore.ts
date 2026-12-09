import { create } from "zustand";

/** A message the list shows: a conversation's row or one of its sub-rows. */
export type ListRowRef = { folder: string; uid: number };

/** A conversation row's key in the expansion state: its message's folder and uid. */
export const conversationRowKey = (folder: string, uid: number) => `${folder}\n${uid}`;

/**
 * The message list's expanded conversations (conversation view), shared with
 * the keyboard shortcuts.
 *
 * State rules:
 * - A conversation row is expanded **by hand** with its count badge and stays
 *   so until collapsed by hand or the list goes to another folder, year,
 *   account, filter or tag (`resetExpanded`). Opening other messages leaves it.
 * - The **open message's** conversation is expanded by itself when the
 *   message has no row of its own and the conversation's row stands for it
 *   (an older message opened from the thread view). That is derived from the
 *   open message, not stored: opening another conversation collapses it again
 *   (unless it was also expanded by hand).
 * - Collapsing such a self-expanded row by hand keeps it collapsed for as
 *   long as that message stays open (`folded`, tied to the open message).
 */
interface ConversationRowsState {
  /** Rows expanded by hand (`conversationRowKey`). */
  expanded: string[];
  /** A self-expanded row collapsed by hand, while `open` (`conversationRowKey` of the open message) stays open. */
  folded: { row: string; open: string } | null;
  /**
   * The messages j / k step through, in the order on screen: a collapsed
   * conversation's row, or an expanded one's sub-rows in its folder. Null
   * while no message list is on screen (the folder's rows are used then).
   */
  order: ListRowRef[] | null;
  /**
   * The place in `order` of the line shown as open, also when that is a
   * conversation's row standing for the open message; -1 when none is.
   */
  orderAt: number;
  /**
   * The same for the search results (SearchResults): the hits, and the
   * messages of a hit's conversation listed under it instead of the hit.
   * Null while no search results are on screen (the hits are used then).
   */
  searchOrder: ListRowRef[] | null;
  /** The place in `searchOrder` of the line shown as open; -1 when none is. */
  searchOrderAt: number;
  toggleExpanded: (row: string) => void;
  setFolded: (folded: { row: string; open: string } | null) => void;
  resetExpanded: () => void;
  setOrder: (order: ListRowRef[] | null, at?: number) => void;
  setSearchOrder: (order: ListRowRef[] | null, at?: number) => void;
}

export const useConversationRowsStore = create<ConversationRowsState>((set) => ({
  expanded: [],
  folded: null,
  order: null,
  orderAt: -1,
  searchOrder: null,
  searchOrderAt: -1,
  toggleExpanded: (row) =>
    set((s) => ({ expanded: s.expanded.includes(row) ? s.expanded.filter((r) => r !== row) : [...s.expanded, row] })),
  setFolded: (folded) => set({ folded }),
  resetExpanded: () => set({ expanded: [], folded: null }),
  setOrder: (order, at = -1) => set({ order, orderAt: at }),
  setSearchOrder: (order, at = -1) => set({ searchOrder: order, searchOrderAt: at }),
}));
