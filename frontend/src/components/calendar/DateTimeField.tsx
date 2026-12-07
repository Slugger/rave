"use client";

import { useEffect, useRef, useState } from "react";
import { CalendarDays, Clock } from "lucide-react";
import { Input } from "@/components/ui/input";
import { getDateFormat } from "@/lib/dateLocale";
import { cn } from "@/lib/utils";
import { useTranslations } from "@/lib/i18n";

/**
 * A date, date-and-time or time field. The browser's own field writes the date
 * (and the clock) the way the browser's language does (03/12/2026, 6:00 PM);
 * with the ISO date format it is a text field written 2026-12-03 08:23 (or
 * 18:00), with a button for the browser's picker. The value is always
 * `YYYY-MM-DD`, `YYYY-MM-DDTHH:MM` or `HH:MM`. Use it for every date or time
 * the user types, so the "Date format" setting holds everywhere.
 */
export function DateTimeField({
  id,
  value,
  dateOnly,
  timeOnly,
  onChange,
  required,
  ariaLabel,
  autoFocus,
  className,
  disabled,
  min,
}: {
  id?: string;
  value: string;
  dateOnly?: boolean;
  timeOnly?: boolean;
  onChange: (value: string) => void;
  required?: boolean;
  ariaLabel?: string;
  autoFocus?: boolean;
  className?: string;
  disabled?: boolean;
  /** Earliest value, in the same form as `value` (passed to the browser's picker). */
  min?: string;
}) {
  const t = useTranslations("calendar.dateField");
  const iso = getDateFormat() === "iso";
  const nativeType = timeOnly ? "time" : dateOnly ? "date" : "datetime-local";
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
        type={nativeType}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        required={required}
        aria-label={ariaLabel}
        autoFocus={autoFocus}
        disabled={disabled}
        min={min}
        className={className}
      />
    );
  }

  const pattern = timeOnly
    ? /^\d{1,2}:\d{2}$/
    : dateOnly
      ? /^\d{4}-\d{2}-\d{2}$/
      : /^\d{4}-\d{2}-\d{2}[ T]\d{1,2}:\d{2}$/;
  const commit = (text: string) => {
    const t = text.trim();
    if (t === "" && !required) {
      onChange("");
      return;
    }
    if (!pattern.test(t)) return;
    if (timeOnly) {
      onChange(t.padStart(5, "0"));
      return;
    }
    const [d, time] = t.split(/[ T]/);
    onChange(dateOnly ? d : `${d}T${time.padStart(5, "0")}`);
  };

  return (
    <div className="relative">
      <Input
        id={id}
        value={draft}
        inputMode="numeric"
        placeholder={timeOnly ? t("timePlaceholder") : dateOnly ? t("datePlaceholder") : t("dateTimePlaceholder")}
        aria-label={ariaLabel}
        autoFocus={autoFocus}
        onChange={(e) => {
          setDraft(e.target.value);
          commit(e.target.value);
        }}
        onBlur={() => setDraft(shown)}
        required={required}
        disabled={disabled}
        className={cn("pr-9", className)}
      />
      <button
        type="button"
        aria-label={timeOnly ? t("pickTime") : t("pickDate")}
        disabled={disabled}
        onClick={() => pickerRef.current?.showPicker?.()}
        className="absolute right-1 top-1/2 flex size-7 -translate-y-1/2 items-center justify-center rounded text-muted-foreground hover:bg-accent"
      >
        {timeOnly ? <Clock className="size-4" /> : <CalendarDays className="size-4" />}
      </button>
      <input
        ref={pickerRef}
        type={nativeType}
        value={value}
        min={min}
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
