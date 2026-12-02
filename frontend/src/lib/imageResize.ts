/**
 * Shrinking images before they are put in a message: done in the browser, so
 * the upload is small too. Re-encoding drops EXIF metadata (GPS position,
 * camera), and the orientation is applied to the pixels.
 */

export type ImageSize = "small" | "medium" | "large" | "original";

export const IMAGE_SIZES: { id: Exclude<ImageSize, "original">; label: string; maxSide: number }[] = [
  { id: "small", label: "Small", maxSide: 640 },
  { id: "medium", label: "Medium", maxSide: 1280 },
  { id: "large", label: "Large", maxSide: 1920 },
];

/** Images within both limits go in as they are, without asking. */
const ASK_ABOVE_SIDE = 1600;
const ASK_ABOVE_BYTES = 500 * 1024;

const PREF_KEY = "rav-image-size";

/** The remembered choice, or "ask". */
export function getImageSizePref(): ImageSize | "ask" {
  try {
    const v = localStorage.getItem(PREF_KEY);
    return v === "small" || v === "medium" || v === "large" || v === "original" ? v : "ask";
  } catch {
    return "ask";
  }
}

export function setImageSizePref(v: ImageSize | "ask"): void {
  try {
    if (v === "ask") localStorage.removeItem(PREF_KEY);
    else localStorage.setItem(PREF_KEY, v);
  } catch {
    // Storage unavailable: the dialog asks each time.
  }
}

export interface ImageInfo {
  width: number;
  height: number;
}

async function decode(file: File): Promise<ImageBitmap> {
  return createImageBitmap(file, { imageOrientation: "from-image" });
}

export async function imageInfo(file: File): Promise<ImageInfo> {
  const bmp = await decode(file);
  const info = { width: bmp.width, height: bmp.height };
  bmp.close();
  return info;
}

/** Animated or vector images are never re-encoded. */
export function canResize(file: File): boolean {
  return /^image\/(jpeg|png|webp|bmp|heic|heif)$/i.test(file.type);
}

export function needsAsking(file: File, info: ImageInfo): boolean {
  return canResize(file) && (Math.max(info.width, info.height) > ASK_ABOVE_SIDE || file.size > ASK_ABOVE_BYTES);
}

/** Pixel size after limiting the longest side to `maxSide` (never enlarged). */
export function scaledSize(info: ImageInfo, maxSide: number): ImageInfo {
  const scale = Math.min(1, maxSide / Math.max(info.width, info.height));
  return { width: Math.max(1, Math.round(info.width * scale)), height: Math.max(1, Math.round(info.height * scale)) };
}

/**
 * The image with its longest side at most `maxSide`. Screenshots and other PNGs
 * stay PNG (sharp text); everything else becomes JPEG.
 */
export async function resizeImage(file: File, maxSide: number): Promise<File> {
  const bmp = await decode(file);
  const { width, height } = scaledSize({ width: bmp.width, height: bmp.height }, maxSide);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    bmp.close();
    return file;
  }
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bmp, 0, 0, width, height);
  bmp.close();
  const png = file.type === "image/png";
  const type = png ? "image/png" : "image/jpeg";
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, png ? undefined : 0.85));
  if (!blob) return file;
  const base = file.name.replace(/\.[^.]+$/, "") || "image";
  return new File([blob], `${base}.${png ? "png" : "jpg"}`, { type, lastModified: Date.now() });
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} kB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}
