"use client";

import { DateTimeField } from "./DateTimeField";
import { useEffect, useMemo, useState } from "react";
import { cn } from "@/lib/utils";
import { useTranslations } from "@/lib/i18n";
import { formatCalendarDate, formatWeekday } from "@/lib/i18n/format";
import {
  DAY_CODES,
  MAX_COUNT,
  MAX_INTERVAL,
  buildRule,
  dayCode,
  describeRecurrence,
  nthWeekday,
  parseRepeat,
  presetOf,
  presetRule,
  repeatProblem,
  type DayCode,
  type RepeatFreq,
  type RepeatPreset,
  type RepeatSpec,
} from "@/lib/recurrence";

const ORDINAL: Record<number, string> = { 1: "first", 2: "second", 3: "third", 4: "fourth", [-1]: "last" };
const FREQS: RepeatFreq[] = ["DAILY", "WEEKLY", "MONTHLY", "YEARLY"];
/** Monday first, as the week is shown. */
const WEEK: DayCode[] = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"];

const selectClass =
  "h-9 rounded-md border border-input bg-background px-2 text-base text-foreground shadow-xs outline-none focus:border-ring focus:ring-[3px] focus:ring-ring/50 dark:bg-input/30 md:text-sm";
const numberClass =
  "h-9 w-20 rounded-md border border-input bg-transparent px-2 text-base shadow-xs outline-none focus:border-ring focus:ring-[3px] focus:ring-ring/50 dark:bg-input/30 md:text-sm";

/** The custom editor's starting point for a series from `start`. */
function defaultSpec(start: Date): RepeatSpec {
  return { freq: "WEEKLY", interval: 1, weekdays: [dayCode(start)], monthly: "day", end: { kind: "never" } };
}

/** `YYYY-MM-DD` of a date. */
function isoDay(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

type RepeatFieldProps = {
  /** The rule now (RRULE value), empty for none. */
  value: string;
  /** The first occurrence (the event's start). */
  start: Date;
  /** A new rule, and why it cannot be saved (null: it can). */
  onChange: (rule: string, problem: string | null) => void;
};

/**
 * Repeat settings of the event form: quick choices (daily, every weekday,
 * weekly on the start's weekday, monthly on its day or nth weekday, yearly
 * on its date) or a custom rule (every N days/weeks/months/years, weekdays,
 * ends never / on a date / after N times), with the rule in words below.
 */
export function RepeatField({ value, start, onChange }: RepeatFieldProps) {
  const tf = useTranslations("calendar.form");
  const validStart = !isNaN(start.getTime()) ? start : new Date();
  // A rule the form cannot show is kept as it is ("keep") until changed.
  const [mode, setMode] = useState<RepeatPreset | "keep">(() => {
    if (!value) return "weekly";
    const preset = presetOf(value, validStart);
    if (preset !== "custom") return preset;
    return parseRepeat(value, validStart) ? "custom" : "keep";
  });
  const [spec, setSpec] = useState<RepeatSpec>(() => parseRepeat(value, validStart) ?? defaultSpec(validStart));

  const startKey = isoDay(validStart);
  // The rule for the current choice; follows the start (weekday, day).
  const rule = useMemo(() => {
    if (mode === "keep") return value;
    if (mode === "custom") return buildRule(spec, validStart);
    return presetRule(mode, validStart);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, spec, startKey, value]);
  const problem = mode === "custom" ? repeatProblem(spec, validStart) : null;
  const problemText = problem ? tf("repeatInvalid", { reason: problem }) : null;

  useEffect(() => {
    if (rule !== value || problemText !== null) onChange(rule, problemText);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rule, problemText]);

  const weekdayLong = (code: DayCode) => formatWeekday(DAY_CODES.indexOf(code), "long");
  const nth = nthWeekday(validStart);
  const presets: { key: Exclude<RepeatPreset, "custom">; label: string }[] = [
    { key: "daily", label: tf("presets.daily") },
    { key: "weekdays", label: tf("presets.weekdays") },
    { key: "weekly", label: tf("presets.weekly", { weekday: weekdayLong(dayCode(validStart)) }) },
    { key: "monthlyDay", label: tf("presets.monthlyDay", { day: validStart.getDate() }) },
    {
      key: "monthlyWeekday",
      label: tf("presets.monthlyWeekday", { ordinal: ORDINAL[nth.n], weekday: weekdayLong(nth.day) }),
    },
    { key: "yearly", label: tf("presets.yearly", { date: formatCalendarDate(validStart, "dayMonthLong") }) },
  ];

  const update = (patch: Partial<RepeatSpec>) => setSpec((s) => ({ ...s, ...patch }));
  const summary = describeRecurrence(rule, validStart);

  return (
    <div className="space-y-2" data-testid="repeat-field">
      <select
        id="event-repeat"
        aria-label={tf("repeatPreset")}
        value={mode === "keep" ? "custom" : mode}
        onChange={(e) => {
          const next = e.target.value as RepeatPreset;
          if (next === "custom") setSpec(parseRepeat(rule, validStart) ?? defaultSpec(validStart));
          setMode(next);
        }}
        className={cn(selectClass, "w-full px-3")}
      >
        {presets.map((p) => (
          <option key={p.key} value={p.key}>
            {p.label}
          </option>
        ))}
        <option value="custom">{tf("presets.custom")}</option>
      </select>

      {mode === "custom" && (
        <div className="space-y-2 rounded-md border border-border p-3 text-sm">
          {/* Every N days / weeks / months / years */}
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-muted-foreground">{tf("every")}</span>
            <input
              type="number"
              min={1}
              max={MAX_INTERVAL}
              value={Number.isFinite(spec.interval) ? spec.interval : ""}
              onChange={(e) => update({ interval: e.target.valueAsNumber })}
              aria-label={tf("interval")}
              className={numberClass}
            />
            <select
              value={spec.freq}
              onChange={(e) => {
                const freq = e.target.value as RepeatFreq;
                update({ freq, weekdays: freq === "WEEKLY" && spec.weekdays.length === 0 ? [dayCode(validStart)] : spec.weekdays });
              }}
              aria-label={tf("repeat")}
              className={selectClass}
            >
              {FREQS.map((f) => (
                <option key={f} value={f}>
                  {tf("unit", { unit: f, count: spec.interval || 1 })}
                </option>
              ))}
            </select>
          </div>

          {/* Weekly: which days */}
          {spec.freq === "WEEKLY" && (
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={tf("onDays")}>
              <span className="mr-1 text-muted-foreground">{tf("onDays")}</span>
              {WEEK.map((d) => {
                const on = spec.weekdays.includes(d);
                return (
                  <button
                    key={d}
                    type="button"
                    aria-pressed={on}
                    title={weekdayLong(d)}
                    onClick={() => update({ weekdays: on ? spec.weekdays.filter((x) => x !== d) : [...spec.weekdays, d] })}
                    className={cn(
                      "size-8 rounded-full border text-xs transition-colors",
                      on ? "border-primary bg-primary text-primary-foreground" : "border-border text-muted-foreground hover:bg-accent",
                    )}
                  >
                    {formatWeekday(DAY_CODES.indexOf(d), "short").slice(0, 2)}
                  </button>
                );
              })}
            </div>
          )}

          {/* Monthly: on the day, or on the nth weekday */}
          {spec.freq === "MONTHLY" && (
            <label className="flex flex-wrap items-center gap-2">
              <span className="text-muted-foreground">{tf("monthlyOn")}</span>
              <select
                value={spec.monthly}
                onChange={(e) => update({ monthly: e.target.value as "day" | "weekday" })}
                className={selectClass}
              >
                <option value="day">{tf("monthlyByDay", { day: validStart.getDate() })}</option>
                <option value="weekday">
                  {tf("monthlyByWeekday", { ordinal: ORDINAL[nth.n], weekday: weekdayLong(nth.day) })}
                </option>
              </select>
            </label>
          )}

          {/* Ends */}
          <fieldset className="space-y-1.5">
            <legend className="mb-1 text-muted-foreground">{tf("ends")}</legend>
            <label className="flex items-center gap-2">
              <input
                type="radio"
                name="repeat-end"
                checked={spec.end.kind === "never"}
                onChange={() => update({ end: { kind: "never" } })}
              />
              {tf("endsNever")}
            </label>
            <label className="flex flex-wrap items-center gap-2">
              <input
                type="radio"
                name="repeat-end"
                checked={spec.end.kind === "until"}
                onChange={() => {
                  const later = new Date(validStart);
                  later.setMonth(later.getMonth() + 3);
                  update({ end: { kind: "until", date: isoDay(later) } });
                }}
              />
              {tf("endsOn")}
              {spec.end.kind === "until" && (
                <DateTimeField
                  dateOnly
                  required
                  value={spec.end.date}
                  min={startKey}
                  onChange={(v) => update({ end: { kind: "until", date: v } })}
                  ariaLabel={tf("endsOn")}
                  className="h-8 w-36"
                />
              )}
            </label>
            <label className="flex flex-wrap items-center gap-2">
              <input
                type="radio"
                name="repeat-end"
                checked={spec.end.kind === "count"}
                onChange={() => update({ end: { kind: "count", count: 10 } })}
              />
              {tf("endsAfter")}
              {spec.end.kind === "count" && (
                <>
                  <input
                    type="number"
                    min={1}
                    max={MAX_COUNT}
                    value={Number.isFinite(spec.end.count) ? spec.end.count : ""}
                    onChange={(e) => update({ end: { kind: "count", count: e.target.valueAsNumber } })}
                    aria-label={tf("endsAfter")}
                    className={numberClass}
                  />
                  <span>{tf("times", { count: spec.end.kind === "count" ? spec.end.count || 0 : 0 })}</span>
                </>
              )}
            </label>
          </fieldset>
        </div>
      )}

      {problemText ? (
        <p className="text-xs text-destructive" role="alert">
          {problemText}
        </p>
      ) : (
        summary && (
          <p className="text-xs text-muted-foreground" data-testid="repeat-summary">
            {summary}
          </p>
        )
      )}
    </div>
  );
}
