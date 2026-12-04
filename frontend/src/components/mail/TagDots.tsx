import type { MessageTag } from "@/types/tag";

/** A message's tags as small color dots (name on hover), as message list and
 * search result rows show them. */
export function TagDots({ tags }: { tags: MessageTag[] | undefined }) {
  if (!tags?.length) return null;
  return (
    <span className="flex shrink-0 items-center gap-0.5" data-testid="tag-dots">
      {tags.map((tag) => (
        <span
          key={tag.id}
          className="size-2 rounded-full"
          style={{ backgroundColor: tag.color }}
          title={tag.name}
        />
      ))}
    </span>
  );
}
