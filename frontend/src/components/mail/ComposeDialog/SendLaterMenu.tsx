"use client";

import { useState } from "react";
import { Popover } from "radix-ui";
import { CalendarClock, ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  formatSendTime,
  fromLocalInputValue,
  inOneHour,
  quickPicks,
  toLocalInputValue,
  tomorrowAt,
} from "@/lib/sendLater";

interface SendLaterMenuProps {
  disabled?: boolean;
  /** Called with the chosen send time (a local pick, as an absolute Date). */
  onPick: (at: Date) => void;
}

/** The arrow half of the split Send button: quick picks and a custom time. */
export function SendLaterMenu({ disabled, onPick }: SendLaterMenuProps) {
  const [open, setOpen] = useState(false);
  const [custom, setCustom] = useState<string | null>(null);
  // Fixed while the menu is open, so the listed times do not drift.
  const [now, setNow] = useState(() => new Date());

  const customAt = custom ? fromLocalInputValue(custom) : null;
  // Against the time the menu opened; checked again on submit.
  const customValid = !!customAt && customAt.getTime() > now.getTime() + 60_000;

  const pick = (at: Date) => {
    setOpen(false);
    setCustom(null);
    onPick(at);
  };

  return (
    <Popover.Root
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) setNow(new Date());
        else setCustom(null);
      }}
    >
      <Popover.Trigger asChild>
        <button
          type="button"
          disabled={disabled}
          aria-label="Send later"
          title="Send later"
          className={cn(
            "inline-flex items-center self-stretch rounded-r-lg border-l border-primary-foreground/25 px-2 text-sm transition-colors",
            "bg-primary text-primary-foreground hover:bg-primary/90",
            "disabled:cursor-not-allowed disabled:opacity-50",
          )}
        >
          <ChevronDown className="size-4" />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          side="top"
          align="start"
          sideOffset={6}
          className="z-[60] w-64 rounded-lg border border-border bg-background p-1 shadow-lg"
        >
          <p className="px-2 py-1.5 text-xs font-medium text-muted-foreground">Send later</p>
          {quickPicks(now).map((p) => (
            <button
              key={p.key}
              type="button"
              onClick={() => pick(p.key === "hour" ? inOneHour(new Date()) : p.at)}
              className="flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent"
            >
              <span>{p.label}</span>
              <span className="text-xs text-muted-foreground">{formatSendTime(p.at, now)}</span>
            </button>
          ))}
          <div className="my-1 border-t border-border" />
          {custom === null ? (
            <button
              type="button"
              onClick={() => setCustom(toLocalInputValue(tomorrowAt(now)))}
              className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent"
            >
              <CalendarClock className="size-4 text-muted-foreground" />
              Pick date and time…
            </button>
          ) : (
            <form
              className="space-y-2 px-2 py-1.5"
              onSubmit={(e) => {
                e.preventDefault();
                if (customAt && customAt.getTime() > Date.now()) pick(customAt);
              }}
            >
              <input
                type="datetime-local"
                aria-label="Send at"
                value={custom}
                min={toLocalInputValue(now)}
                onChange={(e) => setCustom(e.target.value)}
                className="w-full rounded-md border border-border bg-background px-2 py-1 text-sm"
                autoFocus
              />
              {custom && !customValid && (
                <p className="text-xs text-destructive">Pick a time in the future.</p>
              )}
              <button
                type="submit"
                disabled={!customValid}
                className="w-full rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
              >
                Schedule send
              </button>
            </form>
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
