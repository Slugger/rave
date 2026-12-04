// Writes out/csp-hashes.json: the sha256 hashes of every inline <script> in the
// static export (Next's bootstrap and RSC payload scripts, the palette boot
// script from app/layout.tsx). The backend puts them in the app's
// Content-Security-Policy (script-src), so these scripts run and no others.
// Run after `next build` (see the build script in package.json).
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const outDir = process.argv[2] ?? "out";

/** Inline (no src) script bodies of an HTML document. */
export function inlineScripts(html) {
  const scripts = [];
  const re = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
  for (const m of html.matchAll(re)) {
    if (/\bsrc\s*=/i.test(m[1])) continue;
    scripts.push(m[2]);
  }
  return scripts;
}

export function cspHash(script) {
  return `'sha256-${createHash("sha256").update(script, "utf8").digest("base64")}'`;
}

function htmlFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return htmlFiles(p);
    return e.name.endsWith(".html") ? [p] : [];
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const hashes = new Set();
  const files = htmlFiles(outDir);
  for (const file of files) {
    for (const s of inlineScripts(readFileSync(file, "utf8"))) hashes.add(cspHash(s));
  }
  const scriptSrc = [...hashes].sort();
  writeFileSync(join(outDir, "csp-hashes.json"), JSON.stringify({ "script-src": scriptSrc }, null, 2) + "\n");
  console.log(`csp-hashes.json: ${scriptSrc.length} inline script hashes from ${files.length} pages`);
}
