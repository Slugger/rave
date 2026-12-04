"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  IMAGE_SIZES,
  formatBytes,
  resizeImage,
  scaledSize,
  type ImageInfo,
  type ImageSize,
} from "@/lib/imageResize";
import { useTranslations } from "@/lib/i18n";

interface ImageSizeDialogProps {
  file: File;
  info: ImageInfo;
  onChoose: (size: ImageSize | null, remember: boolean) => void;
}

/** Asks how large an inserted image should be; shows each option's real size. */
export function ImageSizeDialog({ file, info, onChoose }: ImageSizeDialogProps) {
  const t = useTranslations("compose.imageSize");
  const tc = useTranslations("common");
  const [choice, setChoice] = useState<ImageSize>("medium");
  const [remember, setRemember] = useState(false);
  const [bytes, setBytes] = useState<Partial<Record<ImageSize, number>>>({ original: file.size });

  // Encode each size once to show what it will weigh (fast for a few images).
  useEffect(() => {
    let cancelled = false;
    (async () => {
      for (const s of IMAGE_SIZES) {
        try {
          const out = await resizeImage(file, s.maxSide);
          if (cancelled) return;
          setBytes((b) => ({ ...b, [s.id]: out.size }));
        } catch {
          // Leave the size unknown.
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [file]);

  // Caught first (window, capture phase) and stopped, so Esc and Enter do not
  // also reach the compose dialog (Esc would close it).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" && e.key !== "Enter") return;
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Escape") onChoose(null, false);
      else onChoose(choice, remember);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [choice, remember, onChoose]);

  const options: { id: ImageSize; label: string; dims: ImageInfo }[] = [
    ...IMAGE_SIZES.map((s) => ({ id: s.id as ImageSize, label: t(s.id), dims: scaledSize(info, s.maxSide) })),
    { id: "original", label: t("original"), dims: info },
  ];

  // Rendered inside the compose dialog (not portalled to <body>): a click
  // outside the compose dialog closes it, and that included this one.
  return (
    <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/50 p-4" onClick={() => onChoose(null, false)}>
      <div
        role="dialog"
        aria-label={t("title")}
        className="w-full max-w-sm rounded-lg border border-border bg-background p-4 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className="text-sm font-semibold">{t("title")}</h2>
        <p className="mt-0.5 truncate text-xs text-muted-foreground">{file.name}</p>

        <div className="mt-3 space-y-1" role="radiogroup">
          {options.map((o) => (
            <button
              key={o.id}
              type="button"
              role="radio"
              aria-checked={choice === o.id}
              onClick={() => setChoice(o.id)}
              onDoubleClick={() => onChoose(o.id, remember)}
              className={cn(
                "flex w-full items-center gap-3 rounded-md border px-3 py-2 text-left text-sm transition-colors",
                choice === o.id ? "border-primary bg-primary/10" : "border-border hover:bg-accent",
              )}
            >
              <span className="flex-1 font-medium">{o.label}</span>
              <span className="text-xs text-muted-foreground">
                {o.dims.width}×{o.dims.height}
              </span>
              <span className="w-16 text-right text-xs text-muted-foreground">
                {bytes[o.id] !== undefined ? formatBytes(bytes[o.id]!) : "…"}
              </span>
            </button>
          ))}
        </div>

        <p className="mt-2 text-[11px] text-muted-foreground">
          {t("metadataHint")}
        </p>

        <label className="mt-3 flex items-center gap-2 text-xs">
          <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
          {t("remember")}
        </label>

        <div className="mt-4 flex justify-end gap-2">
          <Button variant="outline" size="sm" onClick={() => onChoose(null, false)}>
            {tc("cancel")}
          </Button>
          <Button size="sm" onClick={() => onChoose(choice, remember)}>
            {t("insert")}
          </Button>
        </div>
      </div>
    </div>
  );
}
