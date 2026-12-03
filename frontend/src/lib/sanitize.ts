import DOMPurify from "dompurify";

/** Escape text for use inside HTML. */
export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Mail HTML (or anything else from outside) made safe to put into the app's own
 * document: no scripts, event handlers, javascript: URLs, forms or frames, and no
 * <style>/<link>, whose rules would restyle the whole app. Inline style
 * attributes stay. Use only where a sandboxed iframe (EmailRenderer) is not an
 * option.
 */
export function sanitizeHtml(html: string): string {
  return DOMPurify.sanitize(html, {
    FORBID_TAGS: ["style", "link", "form", "input", "button", "textarea", "select", "iframe", "object", "embed", "base", "meta"],
    FORBID_ATTR: ["srcset"],
    ALLOW_DATA_ATTR: false,
  });
}
