/**
 * Where a position in a textarea is on screen, from a hidden copy of the field with the same
 * font, padding and wrapping (a textarea gives no rectangles for its text). Viewport pixels.
 */
const COPIED = [
  "boxSizing", "width", "paddingTop", "paddingRight", "paddingBottom", "paddingLeft",
  "borderTopWidth", "borderRightWidth", "borderBottomWidth", "borderLeftWidth",
  "fontFamily", "fontSize", "fontWeight", "fontStyle", "letterSpacing", "lineHeight",
  "textTransform", "wordSpacing", "textIndent", "tabSize",
] as const;

export function caretRect(el: HTMLTextAreaElement, index: number): { left: number; top: number; height: number } {
  const box = el.getBoundingClientRect();
  const style = window.getComputedStyle(el);
  const mirror = document.createElement("div");
  for (const p of COPIED) mirror.style[p] = style[p];
  mirror.style.position = "fixed";
  mirror.style.visibility = "hidden";
  mirror.style.whiteSpace = "pre-wrap";
  mirror.style.overflowWrap = "break-word";
  mirror.style.top = "0";
  mirror.style.left = "-9999px";
  mirror.textContent = el.value.slice(0, index);
  const mark = document.createElement("span");
  mark.textContent = el.value.slice(index) || ".";
  mirror.appendChild(mark);
  document.body.appendChild(mirror);
  const lineHeight = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.2 || 16;
  const left = box.left + mark.offsetLeft - el.scrollLeft;
  const top = box.top + mark.offsetTop - el.scrollTop;
  mirror.remove();
  return { left, top, height: lineHeight };
}

/**
 * Where a small toolbar goes for a selection starting at `anchor`: centred-ish above it, below
 * when there is no room above, kept inside the window.
 */
export function placeAboveSelection(
  anchor: { left: number; top: number; height: number },
  size: { width: number; height: number },
  view: { width: number; height: number },
  edge = 8,
): { left: number; top: number; below: boolean } {
  const below = anchor.top - size.height - 6 < edge;
  const top = below ? Math.min(anchor.top + anchor.height + 6, view.height - size.height - edge) : anchor.top - size.height - 6;
  const left = Math.max(edge, Math.min(anchor.left - 16, view.width - size.width - edge));
  return { left, top, below };
}
