"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Loader2, Save } from "lucide-react";
import { toast } from "sonner";
import { useCreateTemplate, useTemplates, type Template } from "@/hooks/useTemplates";

/**
 * The compose editor's template menu: the saved templates (click one to
 * insert it at the cursor) and "Save as template…", which keeps the current
 * body and subject under a name. Portaled and fixed to the viewport like the
 * emoji picker, since the toolbar scrolls sideways and would clip it.
 * Buttons use mousedown + preventDefault so the editor keeps its selection.
 */
export function TemplateMenu({
  anchor,
  onPick,
  getCurrent,
  onClose,
}: {
  anchor: React.RefObject<HTMLElement | null>;
  onPick: (template: Template) => void;
  /** The body (HTML) and subject to save; null when there is nothing to save. */
  getCurrent: () => { body_html: string; subject: string; droppedImages?: boolean } | null;
  onClose: () => void;
}) {
  const { data: templates, isLoading } = useTemplates();
  const createTemplate = useCreateTemplate();
  const rootRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const [query, setQuery] = useState("");
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState("");

  useLayoutEffect(() => {
    const place = () => {
      if (!anchor.current) return;
      const r = anchor.current.getBoundingClientRect();
      const width = 256;
      const height = 320;
      const left = Math.max(8, Math.min(r.left, window.innerWidth - width - 8));
      const below = r.bottom + 4;
      const top = below + height > window.innerHeight - 8 ? Math.max(8, r.top - height - 4) : below;
      setPos({ left, top });
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [anchor]);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (rootRef.current && !rootRef.current.contains(t) && !anchor.current?.contains(t)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [onClose, anchor]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = templates ?? [];
    return q ? list.filter((t) => t.name.toLowerCase().includes(q)) : list;
  }, [templates, query]);

  const save = () => {
    const trimmed = name.trim();
    const current = getCurrent();
    if (!trimmed) return;
    if (!current) {
      toast.error("The message is empty");
      return;
    }
    createTemplate.mutate(
      { name: trimmed, subject: current.subject, body_html: current.body_html },
      {
        onSuccess: () => {
          toast.success(
            current.droppedImages
              ? `Template "${trimmed}" saved without its images (add them in Settings → Templates)`
              : `Template "${trimmed}" saved`,
          );
          onClose();
        },
        onError: (e) => toast.error(`Could not save the template: ${e.message}`),
      },
    );
  };

  if (typeof document === "undefined") return null;
  return createPortal(
    <div
      ref={rootRef}
      role="dialog"
      aria-label="Templates"
      style={pos ? { left: pos.left, top: pos.top } : { visibility: "hidden" }}
      className="fixed z-[80] flex max-h-80 w-64 flex-col rounded-lg border border-border bg-popover text-sm shadow-lg"
    >
      {(templates?.length ?? 0) > 6 && (
        <div className="p-2 pb-1">
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && shown[0]) {
                e.preventDefault();
                onPick(shown[0]);
              }
            }}
            placeholder="Search templates"
            aria-label="Search templates"
            className="w-full rounded border border-input bg-background px-2 py-1 text-sm outline-none focus:border-ring focus:ring-1 focus:ring-ring/50"
          />
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto p-1" role="menu">
        {isLoading && <p className="px-2 py-1.5 text-xs text-muted-foreground">Loading…</p>}
        {!isLoading && (templates?.length ?? 0) === 0 && (
          <p className="px-2 py-1.5 text-xs text-muted-foreground">
            No templates yet. Write a message and save it as a template.
          </p>
        )}
        {templates && templates.length > 0 && shown.length === 0 && (
          <p className="px-2 py-1.5 text-xs text-muted-foreground">No template found</p>
        )}
        {shown.map((t) => (
          <button
            key={t.id}
            type="button"
            role="menuitem"
            title={t.subject ? `Subject: ${t.subject}` : undefined}
            onMouseDown={(e) => {
              e.preventDefault();
              onPick(t);
            }}
            className="block w-full truncate rounded px-2 py-1.5 text-left hover:bg-accent"
          >
            {t.name}
          </button>
        ))}
      </div>
      <div className="border-t border-border p-1">
        {naming ? (
          <form
            className="flex items-center gap-1 p-1"
            onSubmit={(e) => {
              e.preventDefault();
              save();
            }}
          >
            <input
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Template name"
              aria-label="Template name"
              maxLength={100}
              className="min-w-0 flex-1 rounded border border-input bg-background px-2 py-1 text-sm outline-none focus:border-ring focus:ring-1 focus:ring-ring/50"
            />
            <button
              type="submit"
              disabled={!name.trim() || createTemplate.isPending}
              className="rounded bg-primary px-2 py-1 text-xs font-medium text-primary-foreground disabled:opacity-50"
            >
              {createTemplate.isPending ? <Loader2 className="size-3.5 animate-spin" /> : "Save"}
            </button>
          </form>
        ) : (
          <button
            type="button"
            onMouseDown={(e) => {
              e.preventDefault();
              setNaming(true);
            }}
            className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left hover:bg-accent"
          >
            <Save className="size-3.5 text-muted-foreground" />
            Save as template…
          </button>
        )}
      </div>
    </div>,
    document.body,
  );
}
