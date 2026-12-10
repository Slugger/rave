"use client";

import { useState, type ReactNode } from "react";
import { avatarColor, avatarInitial } from "@/lib/avatar";
import { cn } from "@/lib/utils";

/**
 * Whether a loaded image is a dark logo on a see-through background, which
 * vanishes against the dark theme: such a one gets a light plate behind it
 * there. Worked out once per image URL from a 24 × 24 copy (the images come
 * from this server, so the canvas may read them); anything unreadable keeps
 * the plain background.
 */
const darkOnClear = new Map<string, boolean>();
export function isDarkOnClear(img: HTMLImageElement): boolean {
  const known = darkOnClear.get(img.src);
  if (known !== undefined) return known;
  let result = false;
  try {
    const size = 24;
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (ctx) {
      ctx.drawImage(img, 0, 0, size, size);
      const { data } = ctx.getImageData(0, 0, size, size);
      let clear = 0;
      let opaque = 0;
      let light = 0;
      for (let i = 0; i < data.length; i += 4) {
        const a = data[i + 3];
        if (a < 32) {
          clear++;
          continue;
        }
        opaque++;
        // Relative luminance (sRGB weights), 0–255.
        light += 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
      }
      const pixels = size * size;
      // A see-through background (a fifth or more of the square clear) and
      // mostly dark ink.
      result = clear / pixels >= 0.2 && opaque > 0 && light / opaque < 90;
    }
  } catch {
    result = false;
  }
  darkOnClear.set(img.src, result);
  return result;
}

/**
 * An image filling its round parent (which is `relative overflow-hidden`):
 * nothing while there is none or when it does not load, so the letter
 * underneath shows. Loaded lazily; a dark logo on a see-through background
 * gets a light plate in the dark theme. Only ever an `<img>`, only from this
 * server.
 */
export function AvatarImage({ src, testId }: { src: string | null | undefined; testId?: string }) {
  const [failed, setFailed] = useState<string | null>(null);
  const [plate, setPlate] = useState<string | null>(null);
  if (!src || failed === src) return null;
  return (
    // eslint-disable-next-line @next/next/no-img-element -- an API image, not a static asset
    <img
      src={src}
      alt=""
      aria-hidden="true"
      loading="lazy"
      decoding="async"
      draggable={false}
      referrerPolicy="no-referrer"
      onError={() => setFailed(src)}
      onLoad={(e) => setPlate(isDarkOnClear(e.currentTarget) ? src : null)}
      className={cn(
        "absolute inset-0 size-full rounded-full bg-white object-cover",
        plate === src ? "dark:bg-white" : "dark:bg-background",
      )}
      data-testid={testId}
    />
  );
}

/**
 * A round avatar: the image (see [`AvatarImage`]) over the coloured letter,
 * which shows while there is none or it does not load. Shared by mail's
 * sender circles and chat.
 */
export function Avatar({
  src,
  name,
  seed,
  className,
  testId,
  imageTestId,
  children,
}: {
  src: string | null | undefined;
  name: string;
  /** What the colour and, without a usable name, the letter come from. */
  seed: string;
  /** Size and text size, e.g. "size-8 text-xs". */
  className?: string;
  testId?: string;
  imageTestId?: string;
  children?: ReactNode;
}) {
  return (
    <span
      aria-hidden="true"
      data-testid={testId}
      className={cn(
        "relative flex size-9 shrink-0 select-none items-center justify-center overflow-hidden rounded-full text-sm font-semibold text-white",
        className,
      )}
      style={{ backgroundColor: avatarColor(seed) }}
    >
      {avatarInitial(name, seed)}
      <AvatarImage src={src} testId={imageTestId} />
      {children}
    </span>
  );
}
