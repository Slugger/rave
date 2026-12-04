"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlarmClock, CalendarClock } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ActionTooltip } from "./ActionTooltip";
import { useSnooze, useUnsnooze } from "@/hooks/useSnooze";
import {
  formatSnoozeTime,
  fromLocalInputValue,
  snoozeOptions,
  toLocalInputValue,
  tomorrowMorning,
} from "@/lib/snooze";
import { cn } from "@/lib/utils";

/** The quick picks and a custom date and time. */
export function SnoozePicker({ onPick }: { onPick: (at: Date) => void }) {
  // Computed when the picker opens, so "Later today" is from now.
  const [now] = useState(() => new Date());
  const options = useMemo(() => snoozeOptions(now), [now]);
  const [custom, setCustom] = useState(false);
  const [value, setValue] = useState(() => toLocalInputValue(tomorrowMorning(now)));
  const picked = fromLocalInputValue(value);
  const valid = !!picked && picked > now;

  return (
    <div className="py-1" role="menu" aria-label="Snooze until">
      <div className="px-3 pb-1 pt-0.5 text-xs font-medium text-muted-foreground">Snooze until…</div>
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          role="menuitem"
          onClick={() => onPick(o.at)}
          className="flex w-full items-center justify-between gap-6 px-3 py-1.5 text-left text-sm transition-colors hover:bg-accent active:bg-accent/70"
        >
          <span>{o.label}</span>
          <span className="text-xs text-muted-foreground">{formatSnoozeTime(o.at, now)}</span>
        </button>
      ))}
      <div className="my-1 border-t border-border" />
      {custom ? (
        <form
          className="flex flex-col gap-2 px-3 py-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            if (picked && picked.getTime() > Date.now()) onPick(picked);
          }}
        >
          <input
            type="datetime-local"
            aria-label="Snooze until date and time"
            value={value}
            min={toLocalInputValue(now)}
            onChange={(e) => setValue(e.target.value)}
            className="rounded border border-input bg-background px-2 py-1 text-sm text-foreground outline-none focus:border-ring focus:ring-1 focus:ring-ring/50"
            autoFocus
          />
          <Button type="submit" size="sm" disabled={!valid}>
            Snooze
          </Button>
        </form>
      ) : (
        <button
          type="button"
          role="menuitem"
          onClick={() => setCustom(true)}
          className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm transition-colors hover:bg-accent active:bg-accent/70"
        >
          <CalendarClock className="size-3.5" />
          Pick date &amp; time
        </button>
      )}
    </div>
  );
}

/** A Snooze button that opens the picker below it. */
export function SnoozeMenu({
  open,
  onOpenChange,
  onPick,
  disabled,
  label = "Snooze",
  showLabel = "xl",
  withTooltip = true,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onPick: (at: Date) => void;
  disabled?: boolean;
  label?: string;
  /** When the button shows its text: from the xl breakpoint, or always. */
  showLabel?: "xl" | "always";
  /** Inside an ActionTooltipProvider (the reading pane's action bar). */
  withTooltip?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const button = (
    <Button
      aria-label={label}
      aria-expanded={open}
      variant="ghost"
      size="sm"
      className="shrink-0 gap-1.5"
      disabled={disabled}
      onClick={() => onOpenChange(!open)}
    >
      <AlarmClock className="size-4" />
      <span className={cn(showLabel === "xl" && "hidden xl:inline")}>{label}</span>
    </Button>
  );

  useEffect(() => {
    if (!open) return;
    function onDown(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) onOpenChange(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.stopPropagation();
        onOpenChange(false);
      }
    }
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [open, onOpenChange]);

  return (
    <div ref={ref} className="relative">
      {withTooltip ? <ActionTooltip label={`${label} (B)`}>{button}</ActionTooltip> : button}
      {open && !disabled ? (
        <div className="absolute left-0 top-full z-50 mt-1 min-w-[220px] rounded-md border border-border bg-popover shadow-md">
          <SnoozePicker
            onPick={(at) => {
              onOpenChange(false);
              onPick(at);
            }}
          />
        </div>
      ) : null}
    </div>
  );
}

/**
 * Snooze with a toast that says until when and offers Undo (which moves the
 * conversation straight back).
 */
export function useSnoozeWithUndo(): (folder: string, uids: number[], until: Date, onDone?: () => void) => void {
  const snooze = useSnooze();
  const unsnooze = useUnsnooze();
  return useCallback(
    (folder, uids, until, onDone) => {
      snooze.mutate(
        { folder, uids, until },
        {
          onSuccess: (res) => {
            onDone?.();
            toast(`Snoozed until ${formatSnoozeTime(until)}`, {
              duration: 5000,
              action: res.message_ids.length
                ? {
                    label: "Undo",
                    onClick: () =>
                      unsnooze.mutate(
                        { messageIds: res.message_ids },
                        { onError: (e) => toast.error(`Undo failed: ${e.message}`) },
                      ),
                  }
                : undefined,
            });
          },
          onError: (e) => toast.error(`Could not snooze: ${e.message}`),
        },
      );
    },
    // The mutation objects change every render; their mutate functions do not.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [snooze.mutate, unsnooze.mutate],
  );
}

/** Unsnooze conversations of the Snoozed folder now. */
export function useUnsnoozeNow(): (uids: number[]) => void {
  const unsnooze = useUnsnooze();
  return useCallback(
    (uids) => {
      unsnooze.mutate(
        { uids },
        {
          onSuccess: (res) => toast(res.moved ? "Unsnoozed" : "Nothing to unsnooze"),
          onError: (e) => toast.error(`Could not unsnooze: ${e.message}`),
        },
      );
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [unsnooze.mutate],
  );
}
