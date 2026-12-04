/**
 * Colour palettes. Every colour in Rave is a CSS variable (globals.css); a
 * palette sets them for light and dark mode on <html>, so it combines with the
 * Light/Dark/System setting. "rave" is the stylesheet's own colours (nothing
 * set). "custom" is derived from one accent colour and a background tone, with
 * lightness kept in a range that stays readable.
 *
 * The computed variables are also kept in localStorage, so an inline script in
 * the page head (layout.tsx) can apply them before the first paint.
 */

export type PaletteId = "rave" | "nordic" | "forest" | "ocean" | "rose" | "graphite" | "contrast" | "custom";
export type Tint = "warm" | "neutral" | "cool";

export const PALETTES: { id: PaletteId; name: string; hint: string }[] = [
  { id: "rave", name: "Rave", hint: "Warm orange (default)" },
  { id: "nordic", name: "Nordic", hint: "Cool blue-grey" },
  { id: "forest", name: "Forest", hint: "Moss green" },
  { id: "ocean", name: "Ocean", hint: "Indigo and deep blue" },
  { id: "rose", name: "Rosé", hint: "Muted rose and plum" },
  { id: "graphite", name: "Graphite", hint: "Neutral grey, minimal accent" },
  { id: "contrast", name: "High contrast", hint: "Sharp edges, strong focus" },
  { id: "custom", name: "Custom", hint: "Your accent colour and tone" },
];

interface Params {
  /** Accent hue and saturation; lightness for light and dark mode. */
  h: number;
  s: number;
  l: number;
  ld: number;
  /** Surface (background) hue and saturation. */
  sh: number;
  ss: number;
}

const PRESETS: Record<Exclude<PaletteId, "rave" | "contrast" | "custom">, Params> = {
  nordic: { h: 210, s: 45, l: 45, ld: 64, sh: 215, ss: 14 },
  forest: { h: 145, s: 42, l: 34, ld: 52, sh: 90, ss: 10 },
  ocean: { h: 232, s: 62, l: 52, ld: 68, sh: 228, ss: 16 },
  rose: { h: 335, s: 52, l: 48, ld: 70, sh: 330, ss: 10 },
  graphite: { h: 220, s: 10, l: 32, ld: 78, sh: 220, ss: 4 },
};

const TINTS: Record<Tint, { sh: number; ss: number }> = {
  warm: { sh: 30, ss: 10 },
  neutral: { sh: 220, ss: 2 },
  cool: { sh: 215, ss: 14 },
};

const hsl = (h: number, s: number, l: number) => `hsl(${Math.round(h)} ${Math.round(s)}% ${Math.round(l)}%)`;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Hex colour to hue/saturation/lightness. */
export function hexToHsl(hex: string): { h: number; s: number; l: number } {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  const n = m ? parseInt(m[1], 16) : 0xd9772b;
  const r = ((n >> 16) & 255) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h *= 60;
  }
  return { h, s: s * 100, l: l * 100 };
}

/** Text on the accent: white on dark accents, near-black on light ones. */
function onAccent(l: number, h: number): string {
  return l > 58 ? hsl(h, 20, 8) : "hsl(0 0% 100%)";
}

function build(p: Params, dark: boolean): Record<string, string> {
  const { h, s, sh, ss } = p;
  const al = dark ? p.ld : p.l;
  const primary = hsl(h, s, al);
  const v: Record<string, string> = dark
    ? {
        background: hsl(sh, ss, 7),
        foreground: hsl(sh, 15, 95),
        card: hsl(sh, Math.min(ss, 10), 12),
        popover: hsl(sh, Math.min(ss, 10), 12),
        secondary: hsl(sh, Math.min(ss, 10), 12),
        muted: hsl(sh, Math.min(ss, 10), 12),
        "muted-foreground": hsl(sh, 6, 64),
        accent: hsl(h, Math.min(s, 20), 22),
        border: hsl(sh, Math.min(ss, 8), 20),
        input: hsl(sh, Math.min(ss, 8), 20),
        sidebar: hsl(sh, Math.min(ss, 10), 12),
        "sidebar-accent": hsl(sh, Math.min(ss, 10), 20),
        "sidebar-border": hsl(sh, Math.min(ss, 8), 20),
      }
    : {
        background: hsl(sh, Math.min(ss, 20), 99.5),
        foreground: hsl(sh, Math.min(ss + 5, 20), 10),
        card: hsl(sh, ss, 96),
        popover: "hsl(0 0% 100%)",
        secondary: hsl(sh, ss, 96),
        muted: hsl(sh, ss, 96),
        "muted-foreground": hsl(sh, 6, 44),
        accent: hsl(h, Math.min(s, 35), 89),
        border: hsl(sh, Math.min(ss, 10), 89),
        input: hsl(sh, Math.min(ss, 10), 89),
        sidebar: hsl(sh, ss, 96),
        "sidebar-accent": hsl(sh, ss, 89),
        "sidebar-border": hsl(sh, Math.min(ss, 10), 89),
      };
  const fg = v.foreground;
  return {
    ...v,
    "card-foreground": fg,
    "popover-foreground": fg,
    "secondary-foreground": fg,
    "accent-foreground": fg,
    "sidebar-foreground": fg,
    "sidebar-accent-foreground": fg,
    primary,
    "primary-foreground": dark ? hsl(sh, 10, 7) : onAccent(al, h),
    ring: primary,
    "sidebar-primary": primary,
    "sidebar-primary-foreground": dark ? hsl(sh, 10, 7) : onAccent(al, h),
    "sidebar-ring": primary,
    "chart-1": primary,
    "chart-2": hsl(h + 15, s, al + 5),
    "chart-3": hsl(h + 30, s - 10, al),
    "chart-4": hsl(h - 10, s, al - 5),
    "chart-5": hsl(h + 5, s - 5, al + 10),
  };
}

function contrast(dark: boolean): Record<string, string> {
  const fg = dark ? "hsl(0 0% 100%)" : "hsl(0 0% 0%)";
  const bg = dark ? "hsl(0 0% 0%)" : "hsl(0 0% 100%)";
  const surface = dark ? "hsl(0 0% 8%)" : "hsl(0 0% 96%)";
  const primary = dark ? "hsl(50 100% 60%)" : "hsl(220 90% 33%)";
  const onPrimary = dark ? "hsl(0 0% 0%)" : "hsl(0 0% 100%)";
  const line = dark ? "hsl(0 0% 62%)" : "hsl(0 0% 40%)";
  return {
    background: bg, foreground: fg, card: surface, "card-foreground": fg, popover: bg, "popover-foreground": fg,
    primary, "primary-foreground": onPrimary, secondary: surface, "secondary-foreground": fg,
    muted: surface, "muted-foreground": dark ? "hsl(0 0% 82%)" : "hsl(0 0% 22%)",
    accent: dark ? "hsl(50 100% 18%)" : "hsl(220 90% 90%)", "accent-foreground": fg,
    border: line, input: line, ring: primary,
    sidebar: surface, "sidebar-foreground": fg, "sidebar-primary": primary, "sidebar-primary-foreground": onPrimary,
    "sidebar-accent": dark ? "hsl(0 0% 18%)" : "hsl(0 0% 86%)", "sidebar-accent-foreground": fg,
    "sidebar-border": line, "sidebar-ring": primary,
    "chart-1": primary, "chart-2": primary, "chart-3": primary, "chart-4": primary, "chart-5": primary,
  };
}

/** Parameters of a custom palette from an accent colour and a tone. */
export function customParams(accentHex: string, tint: Tint): Params {
  const { h, s, l } = hexToHsl(accentHex);
  return {
    h,
    s: clamp(s, 20, 85),
    l: clamp(l, 36, 54),
    ld: clamp(l + 14, 56, 72),
    ...TINTS[tint],
  };
}

export interface PaletteChoice {
  palette: PaletteId;
  accent: string;
  tint: Tint;
}

/** The variables for light and dark mode (null: the stylesheet's own, "rave"). */
export function paletteVars(c: PaletteChoice): { light: Record<string, string>; dark: Record<string, string> } | null {
  if (c.palette === "rave") return null;
  if (c.palette === "contrast") return { light: contrast(false), dark: contrast(true) };
  const p = c.palette === "custom" ? customParams(c.accent, c.tint) : PRESETS[c.palette];
  return { light: build(p, false), dark: build(p, true) };
}

/** Swatch colours for the picker: accent and background in light mode. */
export function paletteSwatch(c: PaletteChoice): { accent: string; surface: string } {
  if (c.palette === "rave") return { accent: "hsl(20 70% 50%)", surface: "hsl(30 10% 96%)" };
  const v = paletteVars(c)!.light;
  return { accent: v.primary, surface: v.card };
}

export const PALETTE_STORAGE_KEY = "rav-palette-vars";
let observer: MutationObserver | null = null;

/** Apply a palette to <html> now and whenever light/dark changes; remember it for the next start. */
export function applyPalette(c: PaletteChoice): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  const vars = paletteVars(c);
  const paint = () => {
    // Only the palette's own variables (other code sets variables here too).
    for (const name of Object.keys(contrast(false))) root.style.removeProperty(`--${name}`);
    if (!vars) return;
    const set = root.classList.contains("dark") ? vars.dark : vars.light;
    for (const [k, val] of Object.entries(set)) root.style.setProperty(`--${k}`, val);
  };
  paint();
  observer?.disconnect();
  observer = new MutationObserver(paint);
  observer.observe(root, { attributes: true, attributeFilter: ["class"] });
  try {
    if (vars) localStorage.setItem(PALETTE_STORAGE_KEY, JSON.stringify(vars));
    else localStorage.removeItem(PALETTE_STORAGE_KEY);
  } catch {
    // only the head start is lost
  }
}

/**
 * Inline script for the page head: applies the remembered palette before the
 * app has loaded (the theme class is set the same way the app does).
 */
export const PALETTE_BOOT_SCRIPT = `(function(){try{var v=JSON.parse(localStorage.getItem("${PALETTE_STORAGE_KEY}")||"null");if(!v)return;var t=localStorage.getItem("rav-theme");var d=t==="dark"||(t!=="light"&&matchMedia("(prefers-color-scheme: dark)").matches);var r=document.documentElement;if(d)r.classList.add("dark");var s=d?v.dark:v.light;for(var k in s)r.style.setProperty("--"+k,s[k]);}catch(e){}})();`;
