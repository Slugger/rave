/**
 * Template placeholders: `{name}` and `{first_name}` are the display name of
 * the first To recipient ("Anna Svensson <anna@example.com>" gives "Anna
 * Svensson" and "Anna"). Without a known name the placeholder stays, so it is
 * seen and filled in by hand.
 */

/** The display name of the first recipient in a To field, or null. */
export function firstRecipientName(to: string): string | null {
  const first = to.split(",").map((s) => s.trim()).find(Boolean);
  if (!first) return null;
  const m = /^"?([^"<]*?)"?\s*<[^>]*>$/.exec(first);
  const name = m?.[1].trim();
  return name ? name : null;
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** The template body with `{name}` / `{first_name}` filled in from the To field. */
export function fillPlaceholders(html: string, to: string): string {
  const name = firstRecipientName(to);
  if (!name) return html;
  const first = name.split(/\s+/)[0];
  return html.replace(/\{name\}/g, escapeHtml(name)).replace(/\{first_name\}/g, escapeHtml(first));
}

/**
 * The compose body made fit to keep as a template: images uploaded to the
 * draft are left out (their address stops working once the draft is gone).
 * Returns the HTML and whether anything was dropped.
 */
export function templateBodyFromCompose(html: string): { html: string; droppedImages: boolean } {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const draftImages = Array.from(doc.body.querySelectorAll("img")).filter((img) =>
    /\/api\/drafts\/[^/]+\/attachments\//.test(img.getAttribute("src") ?? ""),
  );
  draftImages.forEach((img) => img.remove());
  return { html: doc.body.innerHTML, droppedImages: draftImages.length > 0 };
}
