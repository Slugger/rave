"use client";

import { useEffect, useRef, useState } from "react";
import { CalendarDays } from "lucide-react";
import { Input } from "@/components/ui/input";
import { getDateFormat } from "@/lib/dateLocale";

/**
 * A date or date-and-time field. The browser's own field writes the date the
 * way the browser's language does (03/12/2026); with the ISO date format it is
 * a text field written 2026-12-03 08:23, with a button for the browser's picker.
 * The value is always `YYYY-MM-DD` or `YYYY-MM-DDTHH:MM`.
 */
export function DateTimeField({
  id,
  value,
  dateOnly,
  onChange,
  required,
}: {
  id: string;
  value: string;
  dateOnly: boolean;
  onChange: (value: string) => void;
  required?: boolean;
}) {
  const iso = getDateFormat() === "iso";
  const pickerRef = useRef<HTMLInputElement>(null);
  const shown = value.replace("T", " ");
  const [draft, setDraft] = useState(shown);
  useEffect(() => {
    setDraft(shown); // eslint-disable-line react-hooks/set-state-in-effect -- follow a value set from outside
  }, [shown]);

  if (!iso) {
    return (
      <Input
        id={id}
        type={dateOnly ? "date" : "datetime-local"}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        required={required}
      />
    );
  }

  const pattern = dateOnly ? /^\d{4}-\d{2}-\d{2}$/ : /^\d{4}-\d{2}-\d{2}[ T]\d{1,2}:\d{2}$/;
  const commit = (text: string) => {
    const t = text.trim();
    if (!pattern.test(t)) return;
    const [d, time] = t.split(/[ T]/);
    onChange(dateOnly ? d : `${d}T${time.padStart(5, "0")}`);
  };

  return (
    <div className="relative">
      <Input
        id={id}
        value={draft}
        inputMode="numeric"
        placeholder={dateOnly ? "YYYY-MM-DD" : "YYYY-MM-DD HH:MM"}
        onChange={(e) => {
          setDraft(e.target.value);
          commit(e.target.value);
        }}
        onBlur={() => setDraft(shown)}
        required={required}
        className="pr-9"
      />
      <button
        type="button"
        aria-label="Pick a date"
        onClick={() => pickerRef.current?.showPicker?.()}
        className="absolute right-1 top-1/2 flex size-7 -translate-y-1/2 items-center justify-center rounded text-muted-foreground hover:bg-accent"
      >
        <CalendarDays className="size-4" />
      </button>
      <input
        ref={pickerRef}
        type={dateOnly ? "date" : "datetime-local"}
        value={value}
        onChange={(e) => e.target.value && onChange(e.target.value)}
        tabIndex={-1}
        aria-hidden
        // Same place and size as the button: the browser opens its picker
        // at this field (a zero-size field put it in the corner of the page).
        className="pointer-events-none absolute right-1 top-1/2 size-7 -translate-y-1/2 opacity-0"
      />
    </div>
  );
}
