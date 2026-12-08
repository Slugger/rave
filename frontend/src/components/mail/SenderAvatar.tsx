"use client";

import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";
import { avatarColor, avatarInitial } from "@/lib/avatar";
import { useSenderImage } from "@/hooks/useSenderImage";
import { flipDurationMs, type AnimationMode } from "@/lib/motion/config";
import { useTranslations } from "@/lib/i18n";

/**
 * The sender's image filling its round parent (which is `relative
 * overflow-hidden`): nothing while there is none or when it does not load,
 * so the letter underneath shows. Only ever an `<img>` (an SVG logo in an
 * `<img>` runs no script and loads nothing), only from this server.
 */
export function SenderImageFill({ address }: { address: string | undefined }) {
  const src = useSenderImage(address);
  const [failed, setFailed] = useState<string | null>(null);
  if (!src || failed === src) return null;
  return (
    // eslint-disable-next-line @next/next/no-img-element -- an API image, not a static asset
    <img
      src={src}
      alt=""
      aria-hidden="true"
      loading="lazy"
      decoding="async"
      draggable={false}
      referrerPolicy="no-referrer"
      onError={() => setFailed(src)}
      className="absolute inset-0 size-full rounded-full bg-white object-cover dark:bg-zinc-700"
      data-testid="sender-image"
    />
  );
}

interface SenderAvatarProps {
  name: string;
  address: string;
  /** Size and text size, e.g. "size-8 text-sm". */
  className?: string;
  /** Text in the circle (default: the first letter). */
  initials?: string;
  /** A colour class instead of the sender's own colour. */
  colorClassName?: string;
}

/** A round sender avatar: the sender's image, else a coloured letter circle. */
export function SenderAvatar({ name, address, className, initials, colorClassName }: SenderAvatarProps) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "relative flex shrink-0 select-none items-center justify-center overflow-hidden rounded-full font-medium text-white",
        colorClassName,
        className,
      )}
      style={colorClassName ? undefined : { backgroundColor: avatarColor(address || name) }}
      data-testid="sender-avatar"
    >
      {initials ?? avatarInitial(name, address)}
      <SenderImageFill address={address} />
    </span>
  );
}

interface AvatarSelectToggleProps {
  name: string;
  address: string;
  selected: boolean;
  /** Called with whether Shift was held (a range selection in the list). */
  onToggle: (shift: boolean) => void;
  animationMode: AnimationMode;
  /** Tooltip, e.g. how to select more than one (wider layouts). */
  title?: string;
  /** Size, margins and text size of the circle, e.g. "size-10 text-base". */
  className?: string;
  /** Size of the check, e.g. "size-5". */
  checkClassName?: string;
}

/**
 * The sender's circle as the row's selection toggle: selecting flips it round
 * its Y axis to the check on its back (CSS 3D, no layout change). The flip
 * takes the animation level's time and is instant with animations off or
 * reduced motion. A click or Enter/Space here never reaches the row, so it
 * does not open the message. Where there is a pointer that hovers, hovering
 * the row (a `group/row` parent) or the circle shows a faint check over the
 * letter or image, so the circle reads as something to click.
 */
export function AvatarSelectToggle({
  name,
  address,
  selected,
  onToggle,
  animationMode,
  className,
  checkClassName = "size-5",
  title,
}: AvatarSelectToggleProps) {
  const t = useTranslations("mailList");
  const ms = flipDurationMs(animationMode);
  // 3D (perspective, preserve-3d, the back face) only while the circle is turned
  // or turning back: a 3D layer on every row made fast scrolling show black
  // until the browser had painted them.
  const [shownSelected, setShownSelected] = useState(selected);
  const [unflipping, setUnflipping] = useState(false);
  if (shownSelected !== selected) {
    setShownSelected(selected);
    setUnflipping(!selected && ms > 0);
  }
  useEffect(() => {
    if (!unflipping) return;
    const timer = setTimeout(() => setUnflipping(false), ms + 50);
    return () => clearTimeout(timer);
  }, [unflipping, ms]);
  const threeD = selected || unflipping;
  return (
    <button
      type="button"
      aria-label={selected ? t("deselect") : t("select")}
      aria-pressed={selected}
      title={title}
      onClick={(e) => {
        e.stopPropagation();
        onToggle(e.shiftKey);
      }}
      // The row opens the message on Enter/Space; the button's own click toggles.
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") e.stopPropagation();
      }}
      draggable={false}
      className={cn(
        "group/avatar relative shrink-0 rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1",
        threeD && "[perspective:400px]",
        className,
      )}
      data-testid="avatar-toggle"
    >
      <span
        data-testid="avatar-flipper"
        data-flipped={selected ? "true" : "false"}
        className={cn(
          "relative block size-full rounded-full",
          threeD && "[transform-style:preserve-3d]",
          ms > 0 && "transition-transform ease-in-out motion-reduce:transition-none",
          selected && "[transform:rotateY(180deg)]",
        )}
        style={ms > 0 ? { transitionDuration: `${ms}ms` } : undefined}
      >
        <span
          className={cn(
            "absolute inset-0 flex select-none items-center justify-center overflow-hidden rounded-full font-medium text-white",
            threeD && "[backface-visibility:hidden]",
          )}
          style={{ backgroundColor: avatarColor(address || name) }}
          data-testid="sender-avatar"
        >
          {avatarInitial(name, address)}
          <SenderImageFill address={address} />
          {/* The hover hint: a faint check over the face (group-hover only applies
              where the pointer can hover, so not on touch screens). */}
          <span
            aria-hidden="true"
            data-testid="avatar-hover-check"
            className="pointer-events-none absolute inset-0 flex items-center justify-center rounded-full bg-black/35 text-white opacity-0 transition-opacity group-hover/row:opacity-60 group-hover/avatar:opacity-100"
          >
            <svg className={checkClassName} viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
              <path d="M2.5 6l2.5 2.5 4.5-5" />
            </svg>
          </span>
        </span>
        {threeD && (
        <span
          data-testid="avatar-check"
          className="absolute inset-0 flex items-center justify-center rounded-full bg-primary text-primary-foreground [backface-visibility:hidden] [transform:rotateY(180deg)]"
        >
          <svg className={checkClassName} viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
            <path d="M2.5 6l2.5 2.5 4.5-5" />
          </svg>
        </span>
        )}
      </span>
    </button>
  );
}
