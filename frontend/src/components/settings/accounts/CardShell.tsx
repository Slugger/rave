"use client";

import { useId, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * A collapsible account card. The title is the disclosure button (inside the
 * heading, with aria-expanded/aria-controls); actions such as sign-in and
 * remove sit beside it, not inside it. `summary` stays visible when closed;
 * the body is only drawn when open. `panel` (sign-in, remove) shows open or not.
 */
export function CardShell({
  id,
  cardKey,
  label,
  open,
  onToggle,
  icon,
  title,
  subtitle,
  summary,
  actions,
  panel,
  children,
}: {
  /** The element id (search results point at it); default `account-card-<key>`. */
  id?: string;
  cardKey: string;
  label: string;
  open: boolean;
  onToggle: () => void;
  icon: ReactNode;
  title: ReactNode;
  subtitle?: ReactNode;
  summary?: ReactNode;
  actions?: ReactNode;
  panel?: ReactNode;
  children: ReactNode;
}) {
  const bodyId = useId();
  return (
    <article
      id={id ?? `account-card-${cardKey}`}
      className="scroll-mt-6 overflow-hidden rounded-xl border border-border bg-card/40 shadow-sm"
      data-testid="account-card"
      data-open={open}
      aria-label={label}
    >
      <header className="flex flex-wrap items-start gap-3 p-4">
        {icon}
        <div className="min-w-0 flex-1 basis-40 space-y-1">
          <h3 className="text-sm font-semibold">
            <button
              type="button"
              aria-expanded={open}
              aria-controls={bodyId}
              onClick={onToggle}
              className="-mx-1 flex max-w-full items-center gap-1 rounded px-1 text-left hover:text-primary focus-visible:outline-2 focus-visible:outline-ring"
            >
              <ChevronRight aria-hidden className={cn("size-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-90")} />
              <span className="truncate">{title}</span>
            </button>
          </h3>
          {subtitle && <p className="truncate pl-5 text-xs text-muted-foreground">{subtitle}</p>}
          {summary && <div className="space-y-1 pl-5">{summary}</div>}
        </div>
        {actions && <div className="flex items-center gap-1">{actions}</div>}
      </header>
      {panel}
      <div id={bodyId} hidden={!open} data-testid="card-body">
        {open && children}
      </div>
    </article>
  );
}

/** A service chip in a card's summary: Receiving, Sending, Calendar; red for a problem. */
export function ServiceChip({ tone, children }: { tone: "ok" | "error" | "muted"; children: ReactNode }) {
  return (
    <span
      data-testid="service-chip"
      data-tone={tone}
      className={cn(
        "inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-xs font-medium",
        tone === "ok" && "bg-green-500/10 text-green-700 dark:text-green-400",
        tone === "error" && "bg-destructive/10 text-destructive",
        tone === "muted" && "bg-muted text-muted-foreground",
      )}
    >
      {children}
    </span>
  );
}
