"use client";

import { cn } from "@/lib/utils";

/** Props for Switch. */
type SwitchProps = {
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  "aria-label"?: string;
  "aria-labelledby"?: string;
};

/** Accessible toggle switch styled to match the app design system. */
export function Switch({ checked, onChange, disabled, ...ariaProps }: SwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        "relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
        // Off: a mid-grey track, so it reads as "off" and not as disabled
        // (the dark theme's muted track and background thumb were near black).
        checked ? "bg-primary" : "bg-muted-foreground/40",
        disabled && "cursor-not-allowed opacity-50",
      )}
      {...ariaProps}
    >
      <span
        className={cn(
          "pointer-events-none inline-block size-5 rounded-full bg-white shadow-sm ring-1 ring-black/5 transition-transform",
          checked ? "translate-x-5" : "translate-x-0",
        )}
      />
    </button>
  );
}
