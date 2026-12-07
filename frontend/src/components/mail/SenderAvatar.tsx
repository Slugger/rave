"use client";

import { useState } from "react";
import { cn } from "@/lib/utils";
import { avatarColor, avatarInitial } from "@/lib/avatar";
import { useSenderImage } from "@/hooks/useSenderImage";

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
      className="absolute inset-0 size-full rounded-full bg-white object-cover"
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
