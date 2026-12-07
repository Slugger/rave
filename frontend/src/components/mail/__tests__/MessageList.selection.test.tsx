import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Children, isValidElement, type Key, type ReactNode } from "react";

vi.mock("framer-motion", async () => {
  const React = await import("react");
  const { useRef, useEffect, useState } = React;

  function getKeyedChildren(children: ReactNode) {
    return Children.toArray(children).filter(
      (child): child is React.ReactElement => isValidElement(child) && child.key != null,
    );
  }

  function AnimatePresence({ children }: { children: ReactNode }) {
    const prevChildrenByKeyRef = useRef(new Map<Key, React.ReactElement>());
    const prevKeysRef = useRef(new Set<Key>());
    const [displayChildren, setDisplayChildren] = useState<React.ReactElement[]>([]);

    useEffect(() => {
      const keyedChildren = getKeyedChildren(children);
      const currentKeys = new Set(keyedChildren.map((child) => child.key as Key));

      const exitingChildren = Array.from(prevKeysRef.current)
        .filter((key) => !currentKeys.has(key))
        .map((key) => prevChildrenByKeyRef.current.get(key))
        .filter((child): child is React.ReactElement => child != null);

      const nextChildren = [...keyedChildren, ...exitingChildren];
      setDisplayChildren(nextChildren);

      for (const child of keyedChildren) {
        prevChildrenByKeyRef.current.set(child.key as Key, child);
      }
      prevKeysRef.current = currentKeys;
    }, [children]);

    return <>{displayChildren}</>;
  }

  return {
    AnimatePresence,
    motion: {
      div: ({ children, ...props }: React.HTMLAttributes<HTMLDivElement>) => <div {...props}>{children}</div>,
    },
  };
});

const { mockUiState, mockUseMessages } = vi.hoisted(() => ({
  mockUiState: {
    activeFolder: "INBOX",
    activeSource: null as string | null,
    listFilters: [] as string[],
    activeTagId: null as string | null,
    density: "comfortable" as "compact" | "comfortable",
    selectedMessageUid: 1 as number | null,
    selectedMessageUids: [] as number[],
    bulkSelectMode: false,
    keyboardNav: false,
    readingPane: "right" as "right" | "bottom" | "off",
    lastReadingPane: "right" as "right" | "bottom",
    effectiveAnimationMode: "medium" as "rich" | "medium" | "subtle" | "off",
    listAvatarsPhone: true,
    listAvatarsWide: false,
    selectMessage: vi.fn(),
    toggleBulkSelect: vi.fn(),
    selectAllMessages: vi.fn(),
    clearBulkSelection: vi.fn(),
    setKeyboardNav: vi.fn(),
  },
  mockUseMessages: vi.fn(),
}));

const mobile = vi.hoisted(() => ({ value: true }));
vi.mock("@/hooks/useIsMobile", () => ({ useIsMobile: () => mobile.value }));
vi.mock("@/hooks/useSenderImage", () => ({ useSenderImage: () => undefined }));

vi.mock("@/hooks/useLayoutPrefs", () => ({
  useLayoutPrefs: () => ({ setReadingPane: vi.fn(), setConversationView: vi.fn(), setMarkReadDelay: vi.fn() }),
}));

vi.mock("@tanstack/react-virtual", () => ({
  useVirtualizer: ({ count, estimateSize }: { count: number; estimateSize: () => number }) => {
    const size = estimateSize();
    return {
      getVirtualItems: () =>
        Array.from({ length: count }, (_, index) => ({
          index,
          start: index * size,
          size,
        })),
      getTotalSize: () => count * size,
    };
  },
}));

vi.mock("@/hooks/useShownQuickFilters", () => ({
  useShownQuickFilters: () => ["unread", "flagged", "attachments"],
}));

vi.mock("@/hooks/useFolderSources", () => ({
  useListScope: () => ({ year: null, source: null, filters: [] }),
  useListTitle: () => "List",
  useFolderSources: () => ({ data: undefined }),
}));

vi.mock("@/stores/useUiStore", () => {
  const useUiStore = (selector: (state: typeof mockUiState) => unknown) => selector(mockUiState);
  useUiStore.getState = () => mockUiState;
  return { useUiStore };
});

vi.mock("@/hooks/useTags", () => ({
  useTags: () => ({ data: { tags: [] } }),
  useTagMessages: () => ({ data: { messages: [], total_count: 0 }, isLoading: false, isFetching: false, isError: false, refetch: vi.fn() }),
}));

vi.mock("@/hooks/useCompose", () => ({
  useGetDraftAttachments: () => ({ data: null, isPending: false }),
  useOutboxList: () => ({ data: { entries: [] } }),
}));

vi.mock("@/stores/useComposeStore", () => ({
  useComposeStore: () => ({
    openDraft: vi.fn(),
    isOpen: false,
  }),
}));

vi.mock("@/hooks/useSwipeActions", () => ({
  useRowSwipe: () => ({ swipe: undefined, snoozeTarget: null, closeSnooze: () => {}, pickSnooze: () => {} }),
}));

vi.mock("../BulkActionBar", () => ({
  BulkActionBar: () => <div data-testid="bulk-action-bar" />,
}));

const mockUpdateFlags = vi.fn();

vi.mock("@/hooks/useSnooze", () => ({
  DEFAULT_SNOOZED_FOLDER: "Snoozed",
  useSnoozes: () => ({ data: undefined }),
  useSnoozedFolder: () => "Snoozed",
  useSnoozeTimes: () => new Map(),
  useSnooze: () => ({ mutate: vi.fn() }),
  useUnsnooze: () => ({ mutate: vi.fn() }),
}));

vi.mock("@/hooks/useMessages", async () => {
  const actual = await vi.importActual<typeof import("@/hooks/useMessages")>("@/hooks/useMessages");
  return {
    ...actual,
    useMessages: mockUseMessages,
    usePrefetchMessage: () => () => {},
    useMessage: () => ({ data: null, isPending: false }),
    useMessageByMessageId: () => ({ data: undefined, isPending: false }),
    useUpdateFlags: () => ({ mutate: mockUpdateFlags }),
    useRefreshFolder: () => vi.fn(),
  };
});

import { MessageList } from "../MessageList";
import type { FolderId } from "@/types/folder";

function buildMessage(uid: number) {
  return {
    uid,
    folder_id: "encrypted-inbox-token" as FolderId,
    folder_name: "INBOX",
    subject: `Subject ${uid}`,
    from_address: "sender@example.com",
    from_name: `Sender ${uid}`,
    to_addresses: "receiver@example.com",
    cc_addresses: "",
    date: "2026-03-14T00:00:00Z",
    flags: "",
    size: 1024,
    has_attachments: false,
    snippet: "Snippet",
    reaction: null,
    tags: [],
    thread_count: 1,
    unread_count: 0,
  };
}

function setMessages(uids: number[]) {
  const messages = uids.map((uid) => buildMessage(uid));
  mockUseMessages.mockReturnValue({
    data: { pages: [{ messages, total_count: messages.length, syncing: false }] },
    isLoading: false,
    isFetching: false,
    isError: false,
    refetch: vi.fn(),
    fetchNextPage: vi.fn(),
    hasNextPage: false,
    isFetchingNextPage: false,
  });
}

beforeEach(() => {
  mockUiState.selectedMessageUid = null;
  mockUiState.selectedMessageUids = [];
  mockUiState.bulkSelectMode = false;
  mockUiState.selectMessage.mockReset();
  mockUiState.toggleBulkSelect.mockReset();
  mockUiState.clearBulkSelection.mockReset();
  setMessages([1, 2, 3]);
});

describe("opening a message while messages are selected", () => {
  it.each([
    ["a phone", true],
    ["a wide screen", false],
  ])("on %s a tap opens it and keeps the selection", (_, phone) => {
    mobile.value = phone;
    mockUiState.selectedMessageUids = [1];
    mockUiState.bulkSelectMode = true;
    render(<MessageList />);

    fireEvent.click(screen.getByText("Subject 2"));
    expect(mockUiState.selectMessage).toHaveBeenCalledWith(2);
    expect(mockUiState.clearBulkSelection).not.toHaveBeenCalled();
    expect(mockUiState.toggleBulkSelect).not.toHaveBeenCalled();
  });

  it("on a phone the circle selects without opening the message", () => {
    mobile.value = true;
    render(<MessageList />);
    fireEvent.click(screen.getAllByRole("button", { name: "Select" })[1]);
    expect(mockUiState.toggleBulkSelect).toHaveBeenCalledWith(2);
    expect(mockUiState.selectMessage).not.toHaveBeenCalled();
  });
});
