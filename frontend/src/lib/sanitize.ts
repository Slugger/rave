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

/** Tags kept in chat messages' HTML (the Matrix spec's recommended set, without images). */
const CHAT_TAGS = [
  "b", "strong", "i", "em", "u", "del", "s", "strike", "code", "pre", "blockquote", "p", "br", "hr",
  "ul", "ol", "li", "a", "h1", "h2", "h3", "h4", "h5", "h6", "span", "font", "sup", "sub",
  // Slack attachments' fields (GitLab, Jira cards) come as a table.
  "table", "thead", "tbody", "tr", "th", "td",
];

/** Links only to the web and mail. */
const CHAT_LINK = /^(?:https?|mailto):/i;

type Purifier = ReturnType<typeof DOMPurify>;
let chatPurifier: Purifier | null = null;

/**
 * Its own DOMPurify instance, so the hooks below never touch mail HTML:
 * the reply fallback (`<mx-reply>`) goes with its content, and every link
 * opens in a new tab without the opener or a referrer.
 */
function getChatPurifier(): Purifier {
  if (chatPurifier) return chatPurifier;
  const p = DOMPurify(window);
  p.addHook("uponSanitizeElement", (node, data) => {
    if (data.tagName === "mx-reply") node.parentNode?.removeChild(node);
  });
  p.addHook("afterSanitizeAttributes", (node) => {
    if (node.nodeName !== "A") return;
    const el = node as Element;
    const href = el.getAttribute("href");
    if (href && !CHAT_LINK.test(href.trim())) el.removeAttribute("href");
    if (el.hasAttribute("href")) {
      el.setAttribute("target", "_blank");
      el.setAttribute("rel", "noopener noreferrer");
    }
  });
  chatPurifier = p;
  return p;
}

/**
 * A chat message's HTML (Matrix `formatted_body`) made safe to show: only
 * simple formatting (CHAT_TAGS), no attributes but a link's http(s)/mailto
 * href (no style or colour on span/font), no images; anything else becomes
 * its text.
 */
export function sanitizeChatHtml(html: string): string {
  return getChatPurifier().sanitize(html, {
    ALLOWED_TAGS: CHAT_TAGS,
    ALLOWED_ATTR: ["href"],
    ALLOWED_URI_REGEXP: CHAT_LINK,
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false,
    KEEP_CONTENT: true,
  });
}
