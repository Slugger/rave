import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { TagSection } from "../TagSection";
import { UNREAD_BADGE_CLASS } from "../UnreadBadge";
import { useUiStore } from "@/stores/useUiStore";

const { jobs } = vi.hoisted(() => ({ jobs: { current: [] as unknown[] } }));

const tag = (id: string, name: string, unread_count: number, show_in_sidebar = true) => ({
  id,
  name,
  color: "#22c55e",
  keyword: id,
  // The sidebar shows the unread count; the total is larger.
  message_count: unread_count + 10,
  unread_count,
  show_in_sidebar,
  created_at: "",
  updated_at: "",
});

vi.mock("@/hooks/useTags", () => ({
  useTags: () => ({
    data: {
      tags: [
        tag("t1", "Car", 2),
        tag("t2", "Car/Service", 4),
        tag("t3", "Travel/Rome", 1),
        tag("t4", "Old project", 30, false),
        tag("t5", "Archive 2019", 0, false),
      ],
    },
    isLoading: false,
  }),
  useCreateTag: () => ({ mutate: vi.fn(), isPending: false }),
  useDeleteTag: () => ({ mutate: vi.fn(), isPending: false }),
}));

vi.mock("@/hooks/useTagJobs", () => ({
  useTagJobs: () => ({ data: { jobs: jobs.current } }),
  runningJob: (list: { state: string }[] | undefined) => list?.find((j) => j.state === "running"),
}));

const labels = () =>
  screen
    .getAllByRole("button")
    .map((b) => b.textContent?.trim() ?? "")
    .filter((s) => /^(Car|Service|Travel|Rome|Old project|Archive 2019)/.test(s));

describe("sidebar tags", () => {
  beforeEach(() => {
    jobs.current = [];
    localStorage.clear();
    useUiStore.setState({ activeTagId: null, viewMode: "mail", settingsTab: "" });
  });

  it("shows only the tags kept in the sidebar, as a tree, with unread counts", () => {
    render(<TagSection />);
    expect(labels()).toEqual(["Car2", "Service4", "Travel", "Rome1"]);
    expect(screen.queryByText("Old project")).toBeNull();
  });

  it("shows a tag's unread count in the folders' unread pill", () => {
    render(<TagSection />);
    const badge = screen.getByText("4");
    expect(badge.hasAttribute("data-unread-badge")).toBe(true);
    for (const cls of [...UNREAD_BADGE_CLASS.split(" "), "bg-primary", "text-primary-foreground"]) {
      expect(badge.classList.contains(cls), cls).toBe(true);
    }
  });

  it("shows the hidden tags on request", () => {
    render(<TagSection />);
    fireEvent.click(screen.getByRole("button", { name: "Show all tags (2 hidden)…" }));
    // Archive 2019 has only read messages: no badge (not its total of 10).
    expect(labels()).toEqual(["Archive 2019", "Car2", "Service4", "Old project30", "Travel", "Rome1"]);
    fireEvent.click(screen.getByRole("button", { name: "Show fewer tags" }));
    expect(screen.queryByText("Old project")).toBeNull();
  });

  it("collapses a branch and remembers it", () => {
    const { unmount } = render(<TagSection />);
    fireEvent.click(screen.getByRole("button", { name: "Collapse Car" }));
    expect(labels()).toEqual(["Car2", "Travel", "Rome1"]);
    unmount();
    render(<TagSection />);
    expect(labels()).toEqual(["Car2", "Travel", "Rome1"]);
  });

  it("links to Settings → Tags and shows a running job", () => {
    jobs.current = [{ id: "j", state: "running", title: "Projects", done: 10, total: 40 }];
    render(<TagSection />);
    expect(screen.getByText("Projects: 10 of 40")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Manage tags" }));
    expect(useUiStore.getState().viewMode).toBe("settings");
    expect(useUiStore.getState().settingsTab).toBe("tags");
  });
});
