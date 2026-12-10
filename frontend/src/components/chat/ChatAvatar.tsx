"use client";

import { apiLinkUrl } from "@/lib/api";
import { Avatar } from "@/components/ui/Avatar";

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
 * the coloured letter, which shows while there is none or it does not load
 * (the shared [`Avatar`], as mail's sender circles).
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
  return <Avatar src={chatAvatarUrl(avatar, thumb)} name={name} seed={seed} className={className} testId={testId} imageTestId="chat-avatar-image" />;
}
