"use client";

import { useState } from "react";
import { apiLinkUrl } from "@/lib/api";
import { avatarColor, avatarInitial } from "@/lib/avatar";
import { cn } from "@/lib/utils";

/**
 * The URL of a chat avatar: `path` as the server gives it (`/chat/avatar?account=…&mxc=…`,
 * under /api) with the thumbnail size, 48 or 96 pixels; null without one.
 */
export function chatAvatarUrl(path: string | null | undefined, size: 48 | 96): string | null {
  if (!path || !path.startsWith("/chat/avatar?")) return null;
  return apiLinkUrl(`${path}&size=${size}`);
}

/**
 * A round chat avatar: the person's or room's picture from the server, over
 * the coloured letter, which shows while there is none or it does not load.
 * `thumb` is the thumbnail asked for (48 for circles up to 24 CSS pixels).
 */
export function ChatAvatar({
  avatar,
  name,
  seed,
  className,
  thumb = 96,
  testId,
}: {
  avatar: string | null | undefined;
  name: string;
  /** What the colour and the fallback letter come from (a room or user ID). */
  seed: string;
  /** Size and text size, e.g. "size-8 text-xs". */
  className?: string;
  thumb?: 48 | 96;
  testId?: string;
}) {
  const src = chatAvatarUrl(avatar, thumb);
  const [failed, setFailed] = useState<string | null>(null);
  return (
    <span
      aria-hidden
      data-testid={testId}
      className={cn(
        "relative flex size-9 shrink-0 select-none items-center justify-center overflow-hidden rounded-full text-sm font-semibold text-white",
        className,
      )}
      style={{ background: avatarColor(seed) }}
    >
      {avatarInitial(name, seed)}
      {src && failed !== src && (
        // eslint-disable-next-line @next/next/no-img-element -- an API image, not a static asset
        <img
          src={src}
          alt=""
          loading="lazy"
          decoding="async"
          draggable={false}
          referrerPolicy="no-referrer"
          onError={() => setFailed(src)}
          className="absolute inset-0 size-full rounded-full bg-background object-cover"
          data-testid="chat-avatar-image"
        />
      )}
    </span>
  );
}
