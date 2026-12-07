import type { Task } from "@/types/task";

/** The day a task is due ("YYYY-MM-DD"), in its own wall time. */
export function dueDay(task: Pick<Task, "due">): string | null {
  return task.due ? task.due.slice(0, 10) : null;
}

/** "HH:MM" of a timed due, null for a date. */
export function dueTime(task: Pick<Task, "due" | "due_all_day">): string | null {
  if (!task.due || task.due_all_day || task.due.length < 16) return null;
  return task.due.slice(11, 16);
}

function todayIso(now: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

/** Due before today (a date) or before now (a time); never for done tasks. */
export function isOverdue(task: Pick<Task, "due" | "due_all_day" | "completed">, now = new Date()): boolean {
  if (task.completed || !task.due) return false;
  const day = task.due.slice(0, 10);
  const today = todayIso(now);
  if (day !== today) return day < today;
  const time = dueTime(task);
  if (!time) return false;
  const p = (n: number) => String(n).padStart(2, "0");
  return time < `${p(now.getHours())}:${p(now.getMinutes())}`;
}

export type PriorityLevel = "high" | "medium" | "low" | null;

/** VTODO PRIORITY in three steps (1-4 high, 5 medium, 6-9 low; 0 none). */
export function priorityLevel(p: number): PriorityLevel {
  if (p >= 1 && p <= 4) return "high";
  if (p === 5) return "medium";
  if (p >= 6 && p <= 9) return "low";
  return null;
}

export const PRIORITY_VALUES: Record<Exclude<PriorityLevel, null>, number> = { high: 1, medium: 5, low: 9 };

/** Open first, by due (undated last), then their order in the list. */
export function compareTasks(a: Task, b: Task): number {
  if (a.completed !== b.completed) return a.completed ? 1 : -1;
  if (a.completed && b.completed) return (b.completed_at ?? "").localeCompare(a.completed_at ?? "");
  if (a.due !== b.due) {
    if (!a.due) return 1;
    if (!b.due) return -1;
    return a.due.localeCompare(b.due);
  }
  return a.position - b.position || a.title.localeCompare(b.title);
}

/**
 * Tasks as rows: top-level ones in order, each followed by its subtasks (one
 * level shown; a deeper one sits under its nearest ancestor shown). A subtask
 * whose parent is not in `tasks` (filtered out, or in another list) is a row
 * of its own.
 */
export function taskRows(tasks: Task[]): { task: Task; depth: 0 | 1 }[] {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const topOf = (t: Task): Task => {
    let cur = t;
    const seen = new Set<string>();
    while (cur.parent_id && byId.has(cur.parent_id) && !seen.has(cur.id)) {
      seen.add(cur.id);
      cur = byId.get(cur.parent_id)!;
    }
    return cur;
  };
  const children = new Map<string, Task[]>();
  const tops: Task[] = [];
  for (const t of tasks) {
    const top = topOf(t);
    if (top.id === t.id) tops.push(t);
    else children.set(top.id, [...(children.get(top.id) ?? []), t]);
  }
  tops.sort(compareTasks);
  const rows: { task: Task; depth: 0 | 1 }[] = [];
  for (const t of tops) {
    rows.push({ task: t, depth: 0 });
    for (const c of (children.get(t.id) ?? []).sort(compareTasks)) rows.push({ task: c, depth: 1 });
  }
  return rows;
}

/** Reminder choices: minutes before due. All-day dues anchor at 00:00 of the day. */
export const TIMED_REMINDERS = [0, 5, 15, 30, 60, 1440] as const;
export const ALL_DAY_REMINDERS = [-540, 900] as const;
