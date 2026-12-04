"use client";

import { useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { appLocale } from "@/lib/dateLocale";
import { cn } from "@/lib/utils";
import { useTranslations } from "@/lib/i18n";

const pad = (n: number) => String(n).padStart(2, "0");
const iso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/**
 * A small month calendar for picking a day (search operators). Weeks start on
 * Monday. The heading switches to months, then years, for jumping far back.
 * Every control uses mousedown + preventDefault (and the whole calendar
 * swallows mousedown) so the search field keeps the focus and the list stays open.
 */
export function MiniCalendar({ selected, onPick }: { selected?: string; onPick: (isoDay: string) => void }) {
  const t = useTranslations("search");
  const tc = useTranslations("common");
  const initial = selected && /^\d{4}-\d{2}-\d{2}$/.test(selected) ? new Date(`${selected}T00:00`) : new Date();
  const [month, setMonth] = useState(new Date(initial.getFullYear(), initial.getMonth(), 1));
  const [view, setView] = useState<"days" | "months" | "years">("days");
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

  const year = month.getFullYear();
  const firstYear = year - (year % 12);
  const heading =
    view === "days"
      ? month.toLocaleDateString(appLocale(), { month: "long", year: "numeric" })
      : view === "months"
        ? String(year)
        : `${firstYear}–${firstYear + 11}`;
  const step = (dir: number) =>
    view === "days"
      ? shift(dir)
      : setMonth(new Date(year + dir * (view === "months" ? 1 : 12), month.getMonth(), 1));

  return (
    <div className="px-2 pb-1.5 pt-1" onMouseDown={(e) => e.preventDefault()}>
      <div className="mb-1 flex items-center justify-between text-xs font-medium">
        <button type="button" aria-label={tc("previous")} onMouseDown={hold(() => step(-1))} className="rounded p-1 hover:bg-accent">
          <ChevronLeft className="size-3.5" />
        </button>
        <button
          type="button"
          onMouseDown={hold(() => setView(view === "days" ? "months" : "years"))}
          disabled={view === "years"}
          className="rounded px-2 py-0.5 hover:bg-accent disabled:hover:bg-transparent"
          title={view === "days" ? t("chooseMonth") : view === "months" ? t("chooseYear") : undefined}
        >
          {heading}
        </button>
        <button type="button" aria-label={tc("next")} onMouseDown={hold(() => step(1))} className="rounded p-1 hover:bg-accent">
          <ChevronRight className="size-3.5" />
        </button>
      </div>
      {view === "months" && (
        <div className="grid grid-cols-3 gap-1 text-xs">
          {Array.from({ length: 12 }, (_, i) => (
            <button
              key={i}
              type="button"
              onMouseDown={hold(() => {
                setMonth(new Date(year, i, 1));
                setView("days");
              })}
              className={cn("rounded py-2 hover:bg-accent", i === month.getMonth() && "bg-accent font-medium")}
            >
              {new Date(year, i, 1).toLocaleDateString(appLocale(), { month: "short" })}
            </button>
          ))}
        </div>
      )}
      {view === "years" && (
        <div className="grid grid-cols-3 gap-1 text-xs">
          {Array.from({ length: 12 }, (_, i) => firstYear + i).map((y) => (
            <button
              key={y}
              type="button"
              onMouseDown={hold(() => {
                setMonth(new Date(y, month.getMonth(), 1));
                setView("months");
              })}
              className={cn("rounded py-2 hover:bg-accent", y === year && "bg-accent font-medium")}
            >
              {y}
            </button>
          ))}
        </div>
      )}
      {view === "days" && (
      <div className="grid grid-cols-7 gap-0.5 text-center text-[11px]">        {weekdays.map((w, i) => (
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
      )}
    </div>
  );
}
