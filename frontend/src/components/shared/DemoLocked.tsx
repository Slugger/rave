"use client";

import { useEffect, useId, useRef, useState, type HTMLAttributes, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode } from "react";
import { Lock } from "lucide-react";
import { useServerCapability } from "@/hooks/usePgp";
import { useTranslations } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/**
 * The public demo (DEMO_MODE, capability `demo`) refuses a few things on the
 * server. Rather than hiding their buttons (which left visitors wondering
 * whether Rave can do it at all), the web shows them disabled with a short
 * note on why. A locked control never does what it normally does: a click or
 * tap only shows the note.
 */

/** Why something is off in the demo: a key in `demo` of the messages. */
export type DemoLockReason = "lockedServers" | "lockedUploads" | "lockedSecurity" | "lockedSignIn" | "lockedJobs" | "lockedAgents" | "lockedChat";

/** True in the public demo. */
export function useDemo(): boolean {
  return useServerCapability("demo", false);
}

/** Props that make an element look and act disabled while staying focusable and tappable. */
export interface LockedTriggerProps {
  "aria-disabled": true;
  "aria-describedby": string;
  "data-demo-locked": "";
  onClick: (e: MouseEvent) => void;
  onPointerEnter: (e: PointerEvent) => void;
  onPointerLeave: (e: PointerEvent) => void;
  onFocus: () => void;
  onBlur: () => void;
  onKeyDown: (e: KeyboardEvent) => void;
}

/** Look of a locked control (added to its own classes). */
export const LOCKED_CLASS = "cursor-not-allowed opacity-50";

/**
 * A control the demo refuses: `children` draws it with the props given (spread
 * them on the button), and the note says why. `note="below"` shows the note
 * all the time under the control; `"popover"` (for icon buttons and tight
 * rows) shows it on hover, keyboard focus or a tap.
 */
export function DemoLocked({
  reason,
  note = "below",
  side = "bottom",
  align = "end",
  className,
  children,
}: {
  reason: DemoLockReason;
  note?: "below" | "popover";
  side?: "top" | "bottom";
  align?: "start" | "end";
  className?: string;
  children: (props: LockedTriggerProps) => ReactNode;
}) {
  const t = useTranslations("demo");
  const id = useId();
  const [open, setOpen] = useState(false);
  const wrapper = useRef<HTMLSpanElement>(null);

  // A tap elsewhere closes the note (touch screens do not blur on that).
  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => {
      if (!wrapper.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);

  const props: LockedTriggerProps = {
    "aria-disabled": true,
    "aria-describedby": id,
    "data-demo-locked": "",
    onClick: (e) => {
      e.preventDefault();
      e.stopPropagation();
      setOpen(true);
    },
    onPointerEnter: (e) => {
      if (e.pointerType === "mouse") setOpen(true);
    },
    onPointerLeave: (e) => {
      if (e.pointerType === "mouse") setOpen(false);
    },
    onFocus: () => setOpen(true),
    onBlur: () => setOpen(false),
    onKeyDown: (e) => {
      if (e.key === "Escape" && open) {
        e.stopPropagation();
        setOpen(false);
      }
    },
  };

  if (note === "below") {
    return (
      <span ref={wrapper} className={cn("inline-flex flex-col gap-1", align === "end" ? "items-end" : "items-start", className)}>
        {children(props)}
        <DemoNote id={id} text={t(reason)} className="max-w-64" />
      </span>
    );
  }
  return (
    <span ref={wrapper} className={cn("relative inline-flex", className)}>
      {children(props)}
      <span
        id={id}
        role="tooltip"
        className={
          open
            ? cn(
                "absolute z-50 w-56 rounded-md border border-border bg-popover p-2 text-left text-xs font-normal whitespace-normal text-popover-foreground shadow-md",
                side === "top" ? "bottom-full mb-1" : "top-full mt-1",
                align === "end" ? "right-0" : "left-0",
              )
            : "sr-only"
        }
      >
        {t(reason)}
      </span>
    </span>
  );
}

/** The small muted note under a locked control. */
export function DemoNote({ id, text, className, ...rest }: { id?: string; text: string; className?: string } & HTMLAttributes<HTMLSpanElement>) {
  return (
    <span id={id} className={cn("flex items-start gap-1 text-xs font-normal text-muted-foreground", className)} {...rest}>
      <Lock className="mt-0.5 size-3 shrink-0" aria-hidden />
      <span>{text}</span>
    </span>
  );
}

/**
 * A menu entry the demo refuses: shown disabled with the reason under its
 * label. Clicking it does nothing (the menu stays open).
 */
export function DemoLockedMenuItem({
  reason,
  icon,
  role,
  className,
  children,
}: {
  reason: DemoLockReason;
  icon?: ReactNode;
  /** "menuitem" inside a role="menu"; plain lists of buttons leave it out. */
  role?: "menuitem";
  className?: string;
  children: ReactNode;
}) {
  const t = useTranslations("demo");
  const id = useId();
  return (
    <button
      type="button"
      role={role}
      aria-disabled
      aria-describedby={id}
      data-demo-locked=""
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      className={cn("flex w-full cursor-not-allowed items-start gap-2 px-3 py-1.5 text-left text-sm", className)}
    >
      {icon && <span className="mt-0.5 opacity-50">{icon}</span>}
      <span className="min-w-0 flex-1">
        <span className="block opacity-50">{children}</span>
        <DemoNote id={id} text={t(reason)} className="mt-0.5" />
      </span>
    </button>
  );
}

/**
 * A settings tab the demo turns off (Sign-in, Security, Notifications): one
 * card saying what the tab is for and that the demo turns it off, in place of
 * its controls (which are not drawn at all).
 */
export function DemoTabNotice({ title, what }: { title: string; what: string }) {
  const t = useTranslations("demo");
  return (
    <div className="w-full max-w-3xl space-y-8">
      <h2 className="text-lg font-semibold max-md:sr-only">{title}</h2>
      <div role="note" data-testid="demo-tab-notice" className="flex items-start gap-3 rounded-xl border border-border bg-card/40 p-4">
        <Lock className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
        <p className="text-sm">
          {what} <span className="text-muted-foreground">{t("tabOff")}</span>
        </p>
      </div>
    </div>
  );
}
