/**
 * Remote resources in mail HTML (images, stylesheets and fonts on other
 * hosts): found and stripped when the user has not allowed them. Shared by the
 * reader and printing.
 */

/**
 * Strip remote resource URLs from HTML, keeping data: and cid: URIs intact.
 * Returns the cleaned HTML and whether any remote resources were found.
 */
export function stripRemoteResources(html: string): { cleaned: string; hasRemote: boolean } {
  let hasRemote = false;

  // Remote URL pattern: matches both absolute (https?://) and protocol-relative (//host) URLs
  const remoteUrl = /(?:https?:)?\/\/[^\s"')>]+/i;

  // Strip remote src attributes on img tags (keep data: and cid:)
  let cleaned = html.replace(
    /(<img\b[^>]*?\bsrc\s*=\s*)(["'])((?:https?:)?\/\/[^"']*?)\2/gi,
    (_match, prefix, quote, _url) => {
      hasRemote = true;
      return `${prefix}${quote}${quote} data-blocked-src=${quote}${_url}${quote}`;
    },
  );

  // Strip remote srcset attributes
  cleaned = cleaned.replace(
    /(<img\b[^>]*?\bsrcset\s*=\s*)(["'])([^"']*?)\2/gi,
    (match, prefix, quote, value) => {
      if (remoteUrl.test(value)) {
        hasRemote = true;
        return `${prefix}${quote}${quote} data-blocked-srcset=${quote}${value}${quote}`;
      }
      return match;
    },
  );

  // Strip remote background images and any url() references in inline styles or <style> blocks.
  cleaned = cleaned.replace(
    /url\(\s*(["']?)((?:https?:)?\/\/[^)]*?)\1\s*\)/gi,
    (_match, quote, url) => {
      hasRemote = true;
      return `url(${quote}${quote}) /* blocked: ${url} */`;
    },
  );

  // Strip CSS @import with string syntax: @import "https://..." or @import '//...'
  cleaned = cleaned.replace(
    /@import\s+["']((?:https?:)?\/\/[^"']+)["'][^;]*;/gi,
    (_match, url) => {
      hasRemote = true;
      return `/* blocked @import: ${url} */`;
    },
  );

  // Strip all <link> tags that could trigger network activity regardless of scheme:
  // stylesheets, prefetch, preload, dns-prefetch, preconnect, prerender
  cleaned = cleaned.replace(
    /<link\b[^>]*>/gi,
    (match) => {
      const relMatch = match.match(/\brel\s*=\s*["']?([^"'>\s]+)/i);
      const rel = relMatch ? relMatch[1].toLowerCase() : '';
      const networkRels = ['stylesheet', 'prefetch', 'preload', 'dns-prefetch', 'preconnect', 'prerender', 'modulepreload'];
      if (networkRels.includes(rel)) {
        hasRemote = true;
        return `<!-- blocked link[rel=${rel}] -->`;
      }
      // Also strip any link with a remote href regardless of rel
      const hrefMatch = match.match(/\bhref\s*=\s*(["'])((?:https?:)?\/\/[^"']+)\1/i);
      if (hrefMatch) {
        hasRemote = true;
        return `<!-- blocked link: ${hrefMatch[2]} -->`;
      }
      return match;
    },
  );

  // Strip <meta http-equiv="refresh"> — browser-variance risk, not safe to leave
  cleaned = cleaned.replace(
    /<meta\b[^>]*\bhttp-equiv\s*=\s*["']?refresh["']?[^>]*>/gi,
    '<!-- blocked meta refresh -->',
  );

  return { cleaned, hasRemote };
}

/** Check if HTML contains any remote resource URLs (http/https or protocol-relative). */
export function hasRemoteResources(html: string | null): boolean {
  if (!html) return false;
  return (
    // A whole attribute name: Outlook keeps a link's original address in
    // originalsrc="…", which is not something the browser loads.
    /(?<![\w-])(?:src|srcset)\s*=\s*["'](?:https?:)?\/\//i.test(html) ||
    /url\(\s*["']?(?:https?:)?\/\//i.test(html) ||
    /@import\s+["'](?:https?:)?\/\//i.test(html) ||
    /<link\b[^>]*\bhref\s*=\s*["'](?:https?:)?\/\//i.test(html)
  );
}
