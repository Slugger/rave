import { cn } from "@/lib/utils";

/** The pill of a sidebar unread count (folders, tags). */
export const UNREAD_BADGE_CLASS = "min-w-[20px] rounded-full px-1.5 py-0.5 text-center text-xs font-semibold";

/**
 * A sidebar row's unread count: the primary pill, or a muted one (the Drafts
 * folder counts all its messages, not unread ones).
 */
export function UnreadBadge({ count, muted = false, className }: { count: number; muted?: boolean; className?: string }) {
  return (
    <span
      data-unread-badge
      className={cn(
        UNREAD_BADGE_CLASS,
        muted ? "bg-muted-foreground/20 text-muted-foreground" : "bg-primary text-primary-foreground",
        className,
      )}
    >
      {count}
    </span>
  );
}
