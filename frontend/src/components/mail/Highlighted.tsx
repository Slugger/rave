import { splitHighlights, type HighlightRange } from "@/lib/highlight";

/**
 * Plain text with the search terms in `<mark>`. The text is untrusted mail:
 * it is rendered as React text nodes only.
 */
export function Highlighted({
  text,
  ranges,
}: {
  text: string;
  ranges?: readonly HighlightRange[] | null;
}) {
  if (!ranges || ranges.length === 0) return <>{text}</>;
  return (
    <>
      {splitHighlights(text, ranges).map((part, i) =>
        part.hit ? (
          <mark key={i} className="search-hit">
            {part.text}
          </mark>
        ) : (
          part.text
        ),
      )}
    </>
  );
}
