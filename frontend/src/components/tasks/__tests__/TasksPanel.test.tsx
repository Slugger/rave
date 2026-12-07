import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithIntl } from "@/test/intl";
import { useUiStore } from "@/stores/useUiStore";
import type { Task, TaskList } from "@/types/task";
import { TasksPanel } from "../TasksPanel";
import { taskRows } from "../taskUtils";

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), del: vi.fn() }));
vi.mock("@/lib/api", () => ({ apiGet: api.get, apiPost: api.post, apiPut: api.put, apiPatch: api.patch, apiDelete: api.del }));
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));
const env = vi.hoisted(() => ({ mobile: false }));
vi.mock("@/hooks/useIsMobile", () => ({ useIsMobile: () => env.mobile }));

const all = { priority: true, due_time: true, reminders: true };
const lists: TaskList[] = [
  { id: 1, name: "Tasks", color: "blue", kind: "local", account_id: null, account: null, can_write: true, open: 2, detached: false, features: all },
  { id: 2, name: "Errands", color: "green", kind: "caldav", account_id: 5, account: "Home server", can_write: true, open: 1, detached: false, features: all },
  {
    id: 3,
    name: "Shopping",
    color: "teal",
    kind: "google",
    account_id: 7,
    account: "user@example.com",
    can_write: true,
    open: 0,
    detached: false,
    features: { priority: false, due_time: false, reminders: false },
  },
];

function task(over: Partial<Task>): Task {
  return {
    id: "t",
    list_id: 1,
    uid: "u",
    title: "Task",
    notes: "",
    due: null,
    due_all_day: false,
    due_zone: null,
    priority: 0,
    completed: false,
    completed_at: null,
    parent_id: null,
    reminder_minutes: null,
    mail: null,
    created_at: null,
    updated_at: null,
    can_write: true,
    position: 0,
    ...over,
  };
}

const tasksOf: Record<number, Task[]> = {
  1: [
    task({ id: "a", title: "Write report", due: "2020-01-01", due_all_day: true, priority: 1 }),
    task({ id: "b", title: "Collect figures", parent_id: "a", position: 1 }),
    task({ id: "c", title: "Old thing", completed: true, completed_at: "2026-01-01T10:00:00Z" }),
    task({ id: "d", title: "Answer the invoice", mail: { folder: "INBOX", uid: 42, message_id: "<m@example.com>" } }),
  ],
  2: [task({ id: "e", list_id: 2, title: "Buy stamps" })],
  3: [task({ id: "f", list_id: 3, title: "Milk", due: "2030-05-01", due_all_day: true })],
};

function setup() {
  api.get.mockImplementation((path: string) => {
    if (path === "/tasks/lists") return Promise.resolve({ lists });
    const m = /list_id=(\d+)/.exec(path);
    if (m) return Promise.resolve({ tasks: tasksOf[Number(m[1])] ?? [] });
    if (path.endsWith("/mail")) return Promise.resolve({ folder: "INBOX", uid: 42 });
    return Promise.reject(new Error(`unexpected ${path}`));
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return renderWithIntl(
    <QueryClientProvider client={client}>
      <TasksPanel />
    </QueryClientProvider>,
  );
}

describe("TasksPanel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    env.mobile = false;
    act(() => useUiStore.setState({ taskListId: null, taskId: null, viewMode: "tasks" }));
  });

  it("shows the lists grouped by account and the first list's tasks, subtasks under their parent", async () => {
    setup();
    const nav = await screen.findByTestId("task-lists-nav");
    expect(within(nav).getByText("In Rave")).toBeDefined();
    expect(within(nav).getByText("Home server")).toBeDefined();
    expect(within(nav).getByText("user@example.com")).toBeDefined();
    const open = await screen.findByTestId("open-tasks");
    const rows = within(open).getAllByTestId("task-row");
    expect(rows.map((r) => r.textContent?.replace(/\s+/g, " "))).toEqual([
      expect.stringContaining("Write report"),
      expect.stringContaining("Collect figures"),
      expect.stringContaining("Answer the invoice"),
    ]);
    expect(rows[1].className).toContain("pl-9");
    // Overdue in red; the done one waits in the folded Completed section.
    expect(within(rows[0]).getByTestId("task-due").className).toContain("destructive");
    expect(screen.queryByText("Old thing")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Completed (1)" }));
    expect(within(screen.getByTestId("completed-tasks")).getByText("Old thing")).toBeDefined();
  });

  it("switches lists", async () => {
    setup();
    await screen.findByText("Write report");
    fireEvent.click(within(screen.getByTestId("task-lists-nav")).getByRole("button", { name: /Errands/ }));
    expect(await screen.findByText("Buy stamps")).toBeDefined();
    expect(api.get).toHaveBeenCalledWith("/tasks?list_id=2&status=all");
    expect(useUiStore.getState().taskListId).toBe(2);
  });

  it("adds, completes and edits a task (only what changed is sent)", async () => {
    api.post.mockResolvedValue(task({ id: "n", title: "Call the plumber" }));
    api.patch.mockImplementation((_p: string, body: Partial<Task>) => Promise.resolve(task({ id: "a", ...body })));
    setup();
    await screen.findByText("Write report");
    fireEvent.change(screen.getByLabelText("Add a task"), { target: { value: " Call the plumber " } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith("/tasks", { list_id: 1, title: "Call the plumber" }));

    fireEvent.click(screen.getByRole("checkbox", { name: "Mark Write report as done" }));
    await waitFor(() => expect(api.patch).toHaveBeenCalledWith("/tasks/a", { completed: true }));

    fireEvent.click(screen.getByRole("button", { name: /Collect figures/ }));
    const detail = await screen.findByTestId("task-detail");
    fireEvent.change(within(detail).getByLabelText("Title"), { target: { value: "Collect all figures" } });
    fireEvent.change(within(detail).getByLabelText("Priority"), { target: { value: "high" } });
    fireEvent.click(within(detail).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.patch).toHaveBeenCalledWith("/tasks/b", { title: "Collect all figures", priority: 1 }));
  });

  it("a timed due date carries the zone; Google lists offer the date alone", async () => {
    api.patch.mockResolvedValue(task({}));
    setup();
    fireEvent.click(await screen.findByRole("button", { name: /Collect figures/ }));
    let detail = await screen.findByTestId("task-detail");
    fireEvent.change(within(detail).getByLabelText("Due"), { target: { value: "2027-03-01" } });
    fireEvent.change(within(detail).getByLabelText("Time"), { target: { value: "09:30" } });
    fireEvent.click(within(detail).getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(api.patch).toHaveBeenCalledWith("/tasks/b", {
        due: "2027-03-01T09:30:00",
        due_all_day: false,
        due_zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      }),
    );

    fireEvent.click(within(screen.getByTestId("task-lists-nav")).getByRole("button", { name: /Shopping/ }));
    fireEvent.click(await screen.findByRole("button", { name: /Milk/ }));
    detail = await screen.findByTestId("task-detail");
    expect(within(detail).queryByLabelText("Time")).toBeNull();
    expect(within(detail).queryByLabelText("Priority")).toBeNull();
    expect(within(detail).queryByLabelText("Reminder")).toBeNull();
    expect(within(detail).getByText("This list keeps the date only (no time of day).")).toBeDefined();
  });

  it("opens the email a task was made from", async () => {
    setup();
    fireEvent.click(await screen.findByRole("button", { name: /Answer the invoice/ }));
    fireEvent.click(await screen.findByTestId("task-open-email"));
    await waitFor(() => expect(window.location.hash).toBe("#/mail/INBOX/42"));
    expect(api.get).toHaveBeenCalledWith("/tasks/d/mail");
  });

  it("on a phone: lists, then a list's tasks, then the task", async () => {
    env.mobile = true;
    setup();
    const nav = await screen.findByTestId("task-lists-nav");
    expect(screen.queryByTestId("task-list-view")).toBeNull();
    fireEvent.click(within(nav).getByRole("button", { name: /Tasks/ }));
    expect(await screen.findByText("Write report")).toBeDefined();
    expect(screen.queryByTestId("task-lists-nav")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Write report/ }));
    expect(await screen.findByTestId("task-detail")).toBeDefined();
    expect(screen.queryByTestId("task-list-view")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(await screen.findByTestId("task-list-view")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Lists" }));
    expect(await screen.findByTestId("task-lists-nav")).toBeDefined();
  });
});

describe("taskRows", () => {
  it("keeps deeper subtasks under their top task and survives a cycle", () => {
    const rows = taskRows([
      task({ id: "x", title: "Top" }),
      task({ id: "y", title: "Child", parent_id: "x" }),
      task({ id: "z", title: "Grandchild", parent_id: "y" }),
      task({ id: "p", title: "Loop 1", parent_id: "q" }),
      task({ id: "q", title: "Loop 2", parent_id: "p" }),
    ]);
    expect(rows.find((r) => r.task.id === "z")?.depth).toBe(1);
    expect(rows.filter((r) => r.depth === 0).map((r) => r.task.id)).toContain("x");
    expect(rows).toHaveLength(5);
  });
});
