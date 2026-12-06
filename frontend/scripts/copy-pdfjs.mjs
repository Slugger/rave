// Copies the pdf.js worker and the data it fetches on demand (image decoders as
// wasm, standard fonts, ICC profiles) from node_modules/pdfjs-dist into
// public/pdfjs/<version>/, so the PDF preview loads them from this origin (no
// CDN, allowed by the app's CSP) and Next's static export ships them. The
// version in the path keeps a cached worker from an older deploy from ever
// meeting a newer pdf.js API. Run before `next build` / `next dev`.
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = join(root, "node_modules", "pdfjs-dist");
const { version } = JSON.parse(readFileSync(join(src, "package.json"), "utf8"));
const outRoot = join(root, "public", "pdfjs");
const out = join(outRoot, version);

// Drop other versions.
if (existsSync(outRoot)) {
  for (const e of readdirSync(outRoot)) if (e !== version) rmSync(join(outRoot, e), { recursive: true, force: true });
}
mkdirSync(out, { recursive: true });
// .js rather than .mjs: served as JavaScript by any static server.
cpSync(join(src, "build", "pdf.worker.min.mjs"), join(out, "pdf.worker.min.js"));
// QuickJS is only for scripts inside PDFs, which the preview never runs.
cpSync(join(src, "wasm"), join(out, "wasm"), { recursive: true, filter: (p) => !/quickjs/.test(p) });
cpSync(join(src, "standard_fonts"), join(out, "standard_fonts"), { recursive: true });
cpSync(join(src, "iccs"), join(out, "iccs"), { recursive: true });
console.log(`pdf.js ${version} worker and data copied to public/pdfjs/${version}/`);
