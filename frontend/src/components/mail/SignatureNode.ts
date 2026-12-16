import { Node } from "@tiptap/react";
import { sanitizeSignatureHtml } from "@/lib/sanitize";

/** The last signature cleaned, so the editor's HTML on each keystroke does not clean it again. */
let lastClean: { html: string; clean: string } | null = null;

function cleanSignature(html: string): string {
  if (lastClean?.html !== html) lastClean = { html, clean: sanitizeSignatureHtml(html) };
  return lastClean.clean;
}

/**
 * The automatic signature block (see `wrapSignatureHtml`) as one piece in the
 * editor: its HTML is kept as it is (tables, inline styles and all, cleaned
 * by `sanitizeSignatureHtml`) rather than reshaped into the editor's
 * paragraphs, which would lose an HTML signature's layout. It is not edited
 * in place; it is replaced or removed as a whole when the identity changes or
 * the signature is switched off. Without this node the editor would drop the
 * wrapper div on the first edit, and the old signature could no longer be
 * found to replace.
 */
export const SignatureNode = Node.create({
  name: "signature",
  group: "block",
  atom: true,
  selectable: true,
  draggable: false,

  addAttributes() {
    return {
      html: {
        default: "",
        parseHTML: (el: HTMLElement) => el.innerHTML,
        rendered: false,
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-signature="true"]' }];
  },

  renderHTML({ node }) {
    return signatureElement(String(node.attrs.html ?? ""));
  },

  // In the editor: not editable, and its links are not followed (a click
  // would leave the app).
  addNodeView() {
    return ({ node }) => {
      const html = String(node.attrs.html ?? "");
      const dom = signatureElement(html);
      dom.setAttribute("contenteditable", "false");
      dom.addEventListener("click", (e) => {
        if ((e.target as Element | null)?.closest?.("a")) e.preventDefault();
      });
      return {
        dom,
        update: (next) => next.type.name === "signature" && String(next.attrs.html ?? "") === html,
        ignoreMutation: () => true,
      };
    };
  },
});

function signatureElement(html: string): HTMLDivElement {
  const div = document.createElement("div");
  div.className = "email-signature";
  div.setAttribute("data-signature", "true");
  div.innerHTML = cleanSignature(html);
  return div;
}
