/**
 * Tags whose names contain "/" form a tree ("Car/Service" is below "Car"),
 * as Gmail labels do. A parent that is not a tag itself still shows as a
 * node, so the children have somewhere to hang.
 *
 * Also the plan for "Archive a folder as tags": which tags each folder's
 * messages get, and where the plan collides with tags that exist already or
 * with itself.
 */

/** The colours offered for tags. */
export const TAG_COLORS = [
  "#ef4444", // red
  "#f97316", // orange
  "#eab308", // yellow
  "#22c55e", // green
  "#06b6d4", // cyan
  "#3b82f6", // blue
  "#8b5cf6", // violet
  "#ec4899", // pink
  "#6b7280", // gray
];

export interface TagLike {
  id: string;
  name: string;
  message_count: number;
}

export interface TagNode<T extends TagLike> {
  /** The full name ("Car/Service"). */
  path: string;
  /** The last part ("Service"). */
  label: string;
  depth: number;
  /** The tag itself; null for a parent that is only a part of other tags' names. */
  tag: T | null;
  children: TagNode<T>[];
}

export type TagSort = "name" | "count";

const parts = (name: string) => name.split("/").map((p) => p.trim()).filter(Boolean);

/** Messages in a node and below it (a message with two tags of the branch counts twice). */
export function branchCount<T extends TagLike>(node: TagNode<T>): number {
  return (node.tag?.message_count ?? 0) + node.children.reduce((n, c) => n + branchCount(c), 0);
}

/** The tags as a tree, each level sorted by name or by count (largest first). */
export function buildTagTree<T extends TagLike>(tags: T[], sort: TagSort = "name"): TagNode<T>[] {
  const roots: TagNode<T>[] = [];
  const byPath = new Map<string, TagNode<T>>();
  const node = (segs: string[]): TagNode<T> => {
    const path = segs.join("/");
    const key = path.toLowerCase();
    const hit = byPath.get(key);
    if (hit) return hit;
    const made: TagNode<T> = { path, label: segs[segs.length - 1], depth: segs.length - 1, tag: null, children: [] };
    byPath.set(key, made);
    (segs.length === 1 ? roots : node(segs.slice(0, -1)).children).push(made);
    return made;
  };
  for (const tag of tags) {
    const segs = parts(tag.name);
    if (segs.length === 0) continue;
    const n = node(segs);
    // Two tags may differ only by spaces around "/": the first keeps the node.
    if (n.tag) roots.push({ path: tag.name, label: tag.name, depth: 0, tag, children: [] });
    else n.tag = tag;
  }
  const order = (list: TagNode<T>[]) => {
    list.sort((a, b) =>
      sort === "count"
        ? branchCount(b) - branchCount(a) || a.label.localeCompare(b.label, undefined, { sensitivity: "base" })
        : a.label.localeCompare(b.label, undefined, { sensitivity: "base" }),
    );
    list.forEach((n) => order(n.children));
  };
  order(roots);
  return roots;
}

/** The nodes in display order, skipping the children of collapsed paths. */
export function flattenTagTree<T extends TagLike>(nodes: TagNode<T>[], collapsed: ReadonlySet<string> = new Set()): TagNode<T>[] {
  const out: TagNode<T>[] = [];
  const walk = (list: TagNode<T>[]) => {
    for (const n of list) {
      out.push(n);
      if (!collapsed.has(n.path.toLowerCase())) walk(n.children);
    }
  };
  walk(nodes);
  return out;
}

/** Tags below `name` in its branch ("Car/Service" for "Car"). */
export function tagsBelow<T extends TagLike>(tags: T[], name: string): T[] {
  const prefix = `${name.toLowerCase()}/`;
  return tags.filter((t) => t.name.toLowerCase().startsWith(prefix));
}

// ---------------------------------------------------------------------------
// Archive a folder as tags
// ---------------------------------------------------------------------------

/**
 * - parent: every message gets the archived folder's tag ("Car").
 * - flat: one tag per folder level ("Car/Service" → "Car" + "Service").
 * - hierarchy: a tag tree ("Car/Service" → "Car/Service" + "Car").
 */
export type ArchiveMode = "parent" | "flat" | "hierarchy";

/** Tags for a folder at `path` (decoded names from the archived folder down). */
export function tagsForPath(path: string[], mode: ArchiveMode): string[] {
  const segs = path.map((p) => p.replace(/\//g, "-").trim()).filter(Boolean);
  if (segs.length === 0) return [];
  if (mode === "parent") return [segs[0]];
  if (mode === "flat") return unique(segs);
  return segs.map((_, i) => segs.slice(0, i + 1).join("/"));
}

function unique(names: string[]): string[] {
  const seen = new Set<string>();
  return names.filter((n) => {
    const k = n.toLowerCase();
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** Tags typed in a row's field: comma-separated. */
export function parseTagList(text: string): string[] {
  return unique(text.split(",").map((s) => s.trim()).filter(Boolean));
}

export interface PlanRow {
  folder: string;
  tags: string[];
}

export interface PlanIssues {
  /** Tag name (lowercase) → messages of the existing tag. */
  existing: Map<string, number>;
  /** Tag names (lowercase) that are the own tag of two or more folders. */
  shared: Set<string>;
  /** Tags the plan makes. */
  created: string[];
}

/**
 * Where the plan meets tags that exist (their messages get mixed in) and
 * where two folders end up with the same own tag (their most specific one:
 * "Car/Service" and "House/Service" both as "Service"), so they can no
 * longer be told apart. The archived folder's own tag (`rootTag`), which
 * every row may share, is the point of the plan, not a collision.
 */
export function planIssues(rows: PlanRow[], tags: TagLike[], rootTag?: string): PlanIssues {
  const byName = new Map(tags.map((t) => [t.name.toLowerCase(), t.message_count]));
  const existing = new Map<string, number>();
  const created: string[] = [];
  const own = new Map<string, number>();
  for (const row of rows) {
    for (const t of row.tags) {
      const k = t.toLowerCase();
      if (byName.has(k)) existing.set(k, byName.get(k)!);
      else if (!created.some((c) => c.toLowerCase() === k)) created.push(t);
    }
    const last = row.tags[row.tags.length - 1];
    if (last && last.toLowerCase() !== rootTag?.toLowerCase()) own.set(last.toLowerCase(), (own.get(last.toLowerCase()) ?? 0) + 1);
  }
  const shared = new Set([...own].filter(([, n]) => n > 1).map(([k]) => k));
  return { existing, shared, created };
}
