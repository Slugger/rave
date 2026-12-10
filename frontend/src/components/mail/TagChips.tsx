import { cn } from "@/lib/utils";
import { Tag } from "lucide-react";
import { Chip } from "@/components/ui/Chip";
import type { MessageTag } from "@/types/tag";
import { ActionTooltip, ActionTooltipProvider } from "./ActionTooltip";

const MAX_VISIBLE_TAGS = 6;

export function TagChips({ tags, className }: { tags: MessageTag[] | undefined; className?: string }) {
  if (!tags?.length) return null;

  const names = tags.map((tag) => tag.name).join(", ");

  return (
    <ActionTooltipProvider>
      <ActionTooltip label={names}>
        <span
          role="group"
          aria-label={names}
          tabIndex={0}
          className={cn("flex h-4 min-w-0 items-center gap-1 overflow-hidden rounded outline-offset-1", className)}
        >
          {tags.slice(0, MAX_VISIBLE_TAGS).map((tag) => (
            <Chip
              key={tag.id}
              variant="muted"
              icon={<Tag className="size-3 shrink-0" style={{ color: tag.color }} aria-hidden />}
              className="min-w-0 max-w-28 gap-0.5 overflow-hidden px-1 py-0 text-foreground"
            >
              <span className="truncate">{tag.name}</span>
            </Chip>
          ))}
          {tags.length > MAX_VISIBLE_TAGS && (
            <span className="shrink-0 text-xs text-muted-foreground" aria-hidden>…</span>
          )}
        </span>
      </ActionTooltip>
    </ActionTooltipProvider>
  );
}
