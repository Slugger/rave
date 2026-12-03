"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence } from "framer-motion";
import { useUiStore } from "@/stores/useUiStore";
import { AnimatedDiv } from "@/lib/motion/AnimatedDiv";
import { createFadeSlideVariants } from "@/lib/motion/variants";
import { getMotionTokens } from "@/lib/motion/config";
import { SearchBar } from "@/components/mail/SearchBar";
import { SearchResults } from "@/components/mail/SearchResults";
import { MessageActionBar } from "@/components/mail/MessageActionBar";
import { isValidCommittedSearch } from "@/lib/search-parser";
import { useIsMobile } from "@/hooks/useIsMobile";
import { MobileHeader } from "@/components/shared/MobileHeader";

interface ThreePanelLayoutProps {
  sidebar: React.ReactNode;
  messageList: React.ReactNode;
  readingPane: React.ReactNode;
}


const MIN_SIDEBAR_WIDTH = 140;
const MAX_SIDEBAR_WIDTH = 400;
const MIN_MESSAGE_LIST_WIDTH = 280;
const MAX_MESSAGE_LIST_WIDTH = 700;
const MIN_READING_PANE_WIDTH = 420;
const RESIZE_HANDLE_BUDGET = 8;

function ResizeHandle({
  onDrag,
}: {
  onDrag: (deltaX: number) => void;
}) {
  const dragging = useRef(false);
  const lastX = useRef(0);

  const onMouseDown = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      dragging.current = true;
      lastX.current = e.clientX;

      const onMouseMove = (ev: MouseEvent) => {
        if (!dragging.current) return;
        const delta = ev.clientX - lastX.current;
        lastX.current = ev.clientX;
        onDrag(delta);
      };

      const onMouseUp = () => {
        dragging.current = false;
        document.removeEventListener("mousemove", onMouseMove);
        document.removeEventListener("mouseup", onMouseUp);
        document.body.style.cursor = "";
        document.body.style.userSelect = "";
      };

      document.addEventListener("mousemove", onMouseMove);
      document.addEventListener("mouseup", onMouseUp);
      document.body.style.cursor = "col-resize";
      document.body.style.userSelect = "none";
    },
    [onDrag],
  );

  return (
    <button
      type="button"
      aria-label="Resize panel"
      onMouseDown={onMouseDown}
      className="group relative z-10 w-0 cursor-col-resize outline-none"
    >
      {/* Invisible wider hit area */}
      <div className="absolute inset-y-0 -left-1 w-2 group-hover:bg-primary/20 group-active:bg-primary/30" />
    </button>
  );
}

export function ThreePanelLayout({
  sidebar,
  messageList,
  readingPane,
}: ThreePanelLayoutProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const isMobile = useIsMobile();
  const mobilePanelView = useUiStore((s) => s.mobilePanelView);
  const isAnimating = useRef(false);
  const sidebarWidth = useUiStore((s) => s.sidebarWidth);
  const messageListWidth = useUiStore((s) => s.messageListWidth);
  const setSidebarWidth = useUiStore((s) => s.setSidebarWidth);
  const setMessageListWidth = useUiStore((s) => s.setMessageListWidth);
  const selectedMessageUid = useUiStore((s) => s.selectedMessageUid);
  const searchActive = useUiStore((s) => s.searchActive);
  const searchQuery = useUiStore((s) => s.searchQuery);
  const effectiveAnimationMode = useUiStore((s) => s.effectiveAnimationMode);
  const motionTokens = useMemo(() => getMotionTokens(effectiveAnimationMode), [effectiveAnimationMode]);
  const centerTransition = useMemo(() => createFadeSlideVariants(effectiveAnimationMode, "x"), [effectiveAnimationMode]);
  const readingPaneTransition = useMemo(() => createFadeSlideVariants(effectiveAnimationMode, "x"), [effectiveAnimationMode]);
  const readingPaneVisible = useUiStore((s) => s.readingPaneVisible);
  const hasValidCommittedSearch = isValidCommittedSearch(searchQuery);
  const showSearchResults = searchActive && hasValidCommittedSearch;
  const [containerWidth, setContainerWidth] = useState<number | null>(null);

  useEffect(() => {
    const node = containerRef.current;
    if (!node) return;

    setContainerWidth(node.getBoundingClientRect().width);
    if (typeof ResizeObserver === "undefined") return;

    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      setContainerWidth(entry.contentRect.width);
    });

    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const maxMessageListWidth = useMemo(() => {
    if (!readingPaneVisible) {
      return MAX_MESSAGE_LIST_WIDTH;
    }

    if (containerWidth == null) {
      return MAX_MESSAGE_LIST_WIDTH;
    }

    const remaining = Math.floor(
      containerWidth -
      sidebarWidth -
      RESIZE_HANDLE_BUDGET -
      MIN_READING_PANE_WIDTH,
    );

    return Math.max(
      MIN_MESSAGE_LIST_WIDTH,
      Math.min(MAX_MESSAGE_LIST_WIDTH, remaining),
    );
  }, [containerWidth, readingPaneVisible, sidebarWidth]);

  const resolvedMessageListWidth = readingPaneVisible
    ? Math.max(MIN_MESSAGE_LIST_WIDTH, Math.min(messageListWidth, maxMessageListWidth))
    : null;

  const handleSidebarDrag = useCallback(
    (delta: number) => {
      const current = useUiStore.getState().sidebarWidth;
      setSidebarWidth(Math.max(MIN_SIDEBAR_WIDTH, Math.min(MAX_SIDEBAR_WIDTH, current + delta)));
    },
    [setSidebarWidth],
  );

  const handleMessageListDrag = useCallback(
    (delta: number) => {
      const current = useUiStore.getState().messageListWidth;
      setMessageListWidth(
        Math.max(MIN_MESSAGE_LIST_WIDTH, Math.min(maxMessageListWidth, current + delta)),
      );
    },
    [maxMessageListWidth, setMessageListWidth],
  );

  // Track animation state to let consumers avoid expensive work during transitions
  useEffect(() => {
    isAnimating.current = true;
    const t = setTimeout(() => { isAnimating.current = false; }, motionTokens.duration.normal * 1000 + 20);
    return () => clearTimeout(t);
  }, [mobilePanelView, motionTokens.duration.normal]);

  // Mobile branch: list and reading pane slide sideways; the folder tree is a
  // drawer over the list, only as wide as it needs, closed by tapping outside.
  if (isMobile) {
    const view = mobilePanelView;
    const slide = `transform ${motionTokens.duration.normal * 1000}ms cubic-bezier(0.2, 0, 0, 1)`;
    const pane = (offset: number): React.CSSProperties => ({
      position: "absolute",
      inset: 0,
      transform: `translateX(${offset}%)`,
      transition: slide,
      willChange: "transform",
    });
    const drawerOpen = view === "sidebar";

    return (
      <div ref={containerRef} className="relative h-full min-h-0 w-full overflow-hidden">
        <div
          style={pane(view === "reading" ? -100 : 0)}
          {...(view !== "list" ? { inert: true } : {})}
          className="flex flex-col"
        >
          <MobileHeader panel="list" />
          {/* The list and search results scroll themselves; a scrolling wrapper here gave a second scrollbar. */}
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">{showSearchResults ? <SearchResults /> : messageList}</div>
        </div>

        <div
          style={pane(view === "reading" ? 0 : 100)}
          {...(view !== "reading" ? { inert: true } : {})}
          className="flex flex-col"
        >
          <MobileHeader panel="reading" />
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">{readingPane}</div>
        </div>

        {/* Tap outside the drawer to close it */}
        <div
          aria-hidden
          onClick={() => useUiStore.getState().setMobilePanelView("list")}
          className="absolute inset-0 z-20 bg-black/50 transition-opacity"
          style={{
            opacity: drawerOpen ? 1 : 0,
            pointerEvents: drawerOpen ? "auto" : "none",
            transitionDuration: `${motionTokens.duration.normal * 1000}ms`,
          }}
        />

        {/* Folder drawer */}
        <div
          style={{
            position: "absolute",
            top: 0,
            bottom: 0,
            left: 0,
            width: "min(72vw, 260px)",
            transform: `translateX(${drawerOpen ? 0 : -100}%)`,
            transition: slide,
            willChange: "transform",
          }}
          {...(!drawerOpen ? { inert: true } : {})}
          className="z-30 overflow-y-auto bg-sidebar shadow-xl"
        >
          {sidebar}
        </div>
      </div>
    );
  }

  return (
    <div ref={containerRef} className="flex h-full min-h-0 w-full overflow-hidden">
      {/* Folder sidebar */}
      <aside
        className="shrink-0 overflow-x-hidden overflow-y-auto bg-sidebar"
        style={{ width: sidebarWidth }}
      >
        {sidebar}
      </aside>

      {/* Resize handle: sidebar | message list */}
      <ResizeHandle onDrag={handleSidebarDrag} />

      {/* Center panel — search bar + message list or search results */}
      <main
        className={
          readingPaneVisible
            ? "flex shrink-0 flex-col overflow-hidden border-x border-border"
            : "flex min-w-0 flex-1 flex-col overflow-hidden border-l border-border"
        }
        style={readingPaneVisible ? { width: resolvedMessageListWidth ?? messageListWidth } : undefined}
      >
        <SearchBar />
        <AnimatePresence mode="wait" initial={false}>
          {showSearchResults ? (
            <AnimatedDiv
              key="search"
              data-testid="three-panel-search-transition"
              variants={centerTransition}
              initial={centerTransition.initial}
              animate={centerTransition.animate}
              exit={centerTransition.exit}
              className="flex min-h-0 flex-1 flex-col"
            >
              <SearchResults />
            </AnimatedDiv>
          ) : (
            <AnimatedDiv
              key="list"
              data-testid="three-panel-list-transition"
              variants={centerTransition}
              initial={centerTransition.initial}
              animate={centerTransition.animate}
              exit={centerTransition.exit}
              className="flex-1 overflow-y-auto"
            >
              {messageList}
            </AnimatedDiv>
          )}
        </AnimatePresence>
      </main>

      {/* Resize handle: message list | reading pane */}
      <AnimatePresence initial={false}>
        {readingPaneVisible && (
          <AnimatedDiv
            key="reading-pane"
            data-testid="three-panel-reading-pane-transition"
            variants={readingPaneTransition}
            initial={readingPaneTransition.initial}
            animate={readingPaneTransition.animate}
            exit={readingPaneTransition.exit}
            className="flex min-h-0 min-w-0 flex-1"
          >
            <ResizeHandle onDrag={handleMessageListDrag} />
            <section className="flex min-h-0 min-w-0 flex-1 flex-col">
              <MessageActionBar />
              {selectedMessageUid !== null ? (
                <div className="flex min-h-0 flex-1">{readingPane}</div>
              ) : (
                <div className="flex h-full w-full items-center justify-center">
                  <span className="text-2xl font-bold tracking-tight text-muted-foreground/40 select-none">
                    Rave
                  </span>
                </div>
              )}
            </section>
          </AnimatedDiv>
        )}
      </AnimatePresence>
    </div>
  );
}
