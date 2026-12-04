"use client";

import { useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { appLocale } from "@/lib/dateLocale";
import { cn } from "@/lib/utils";

const pad = (n: number) => String(n).padStart(2, "0");
const iso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/**
 * A small month calendar for picking a day (search operators). Weeks start on
 * Monday; every control uses mousedown + preventDefault so the search field
 * keeps the focus.
 */
export function MiniCalendar({ selected, onPick }: { selected?: string; onPick: (isoDay: string) => void }) {
  const initial = selected && /^\d{4}-\d{2}-\d{2}$/.test(selected) ? new Date(`${selected}T00:00`) : new Date();
  const [month, setMonth] = useState(new Date(initial.getFullYear(), initial.getMonth(), 1));
  const today = iso(new Date());

  const first = new Date(month.getFullYear(), month.getMonth(), 1);
  const offset = (first.getDay() + 6) % 7; // Monday first
  const days = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const cells: (Date | null)[] = [
    ...Array.from({ length: offset }, () => null),
    ...Array.from({ length: days }, (_, i) => new Date(month.getFullYear(), month.getMonth(), i + 1)),
  ];
  const weekdays = Array.from({ length: 7 }, (_, i) =>
    new Date(2024, 0, 1 + i).toLocaleDateString(appLocale(), { weekday: "narrow" }),
  );
  const shift = (n: number) => setMonth(new Date(month.getFullYear(), month.getMonth() + n, 1));
  const hold = (fn: () => void) => (e: React.MouseEvent) => {
    e.preventDefault();
    fn();
  };

  return (
    <div className="px-2 pb-1.5 pt-1">
      <div className="mb-1 flex items-center justify-between text-xs font-medium">
        <button type="button" aria-label="Previous month" onMouseDown={hold(() => shift(-1))} className="rounded p-1 hover:bg-accent">
          <ChevronLeft className="size-3.5" />
        </button>
        <span>{month.toLocaleDateString(appLocale(), { month: "long", year: "numeric" })}</span>
        <button type="button" aria-label="Next month" onMouseDown={hold(() => shift(1))} className="rounded p-1 hover:bg-accent">
          <ChevronRight className="size-3.5" />
        </button>
      </div>
      <div className="grid grid-cols-7 gap-0.5 text-center text-[11px]">
        {weekdays.map((w, i) => (
          <span key={i} className="py-0.5 text-muted-foreground">
            {w}
          </span>
        ))}
        {cells.map((d, i) =>
          d ? (
            <button
              key={i}
              type="button"
              onMouseDown={hold(() => onPick(iso(d)))}
              className={cn(
                "rounded py-1 hover:bg-accent",
                iso(d) === today && "font-semibold text-primary",
                iso(d) === selected && "bg-primary text-primary-foreground hover:bg-primary",
              )}
            >
              {d.getDate()}
            </button>
          ) : (
            <span key={i} />
          ),
        )}
      </div>
    </div>
  );
}
