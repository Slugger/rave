"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Loader2, Save } from "lucide-react";
import { toast } from "sonner";
import { useCreateTemplate, useTemplates, type Template } from "@/hooks/useTemplates";
import { useTranslations } from "@/lib/i18n";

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
  const t = useTranslations("compose.templates");
  const tc = useTranslations("common");
  const te = useTranslations("compose.editor");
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
    return q ? list.filter((tpl) => tpl.name.toLowerCase().includes(q)) : list;
  }, [templates, query]);

  const save = () => {
    const trimmed = name.trim();
    const current = getCurrent();
    if (!trimmed) return;
    if (!current) {
      toast.error(t("messageEmpty"));
      return;
    }
    createTemplate.mutate(
      { name: trimmed, subject: current.subject, body_html: current.body_html },
      {
        onSuccess: () => {
          toast.success(
            current.droppedImages
              ? t("savedWithoutImages", { name: trimmed })
              : t("saved", { name: trimmed }),
          );
          onClose();
        },
        onError: (e) => toast.error(t("saveFailed", { error: e.message })),
      },
    );
  };

  if (typeof document === "undefined") return null;
  return createPortal(
    <div
      ref={rootRef}
      role="dialog"
      aria-label={te("templates")}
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
            placeholder={t("search")}
            aria-label={t("search")}
            className="w-full rounded border border-input bg-background px-2 py-1 text-sm outline-none focus:border-ring focus:ring-1 focus:ring-ring/50"
          />
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto p-1" role="menu">
        {isLoading && <p className="px-2 py-1.5 text-xs text-muted-foreground">{tc("loading")}</p>}
        {!isLoading && (templates?.length ?? 0) === 0 && (
          <p className="px-2 py-1.5 text-xs text-muted-foreground">
            {t("empty")}
          </p>
        )}
        {templates && templates.length > 0 && shown.length === 0 && (
          <p className="px-2 py-1.5 text-xs text-muted-foreground">{t("noneFound")}</p>
        )}
        {shown.map((tpl) => (
          <button
            key={tpl.id}
            type="button"
            role="menuitem"
            title={tpl.subject ? t("subject", { subject: tpl.subject }) : undefined}
            onMouseDown={(e) => {
              e.preventDefault();
              onPick(tpl);
            }}
            className="block w-full truncate rounded px-2 py-1.5 text-left hover:bg-accent"
          >
            {tpl.name}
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
              placeholder={t("name")}
              aria-label={t("name")}
              maxLength={100}
              className="min-w-0 flex-1 rounded border border-input bg-background px-2 py-1 text-sm outline-none focus:border-ring focus:ring-1 focus:ring-ring/50"
            />
            <button
              type="submit"
              disabled={!name.trim() || createTemplate.isPending}
              className="rounded bg-primary px-2 py-1 text-xs font-medium text-primary-foreground disabled:opacity-50"
            >
              {createTemplate.isPending ? <Loader2 className="size-3.5 animate-spin" /> : tc("save")}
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
            {t("saveAs")}
          </button>
        )}
      </div>
    </div>,
    document.body,
  );
}
