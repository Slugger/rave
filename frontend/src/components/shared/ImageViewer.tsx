"use client";

import { Dialog } from "radix-ui";
import { Download, X } from "lucide-react";
import { useTranslations } from "@/lib/i18n";
import { ZoomableImage } from "@/components/shared/ZoomableImage";

/**
 * A picture opened over the page (chat pictures, pictures in a mail's text):
 * zoomable, with its name, a download when there is one, and a close button.
 */
export function ImageViewer({ src, download, name, onClose }: { src: string; download?: string; name: string; onClose: () => void }) {
  const tc = useTranslations("common");
  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/80" />
        <Dialog.Content
          className="fixed inset-0 z-50 flex flex-col focus:outline-none"
          data-testid="chat-lightbox"
          aria-describedby={undefined}
          onClick={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
        >
          <div className="flex items-center gap-2 px-4 py-3 text-white">
            <Dialog.Title className="min-w-0 flex-1 truncate text-sm font-medium">{name}</Dialog.Title>
            {download && (
              <a href={download} download={name} className="rounded-md p-1.5 hover:bg-white/15" title={tc("download")} aria-label={tc("download")}>
                <Download className="size-5" />
              </a>
            )}
            <Dialog.Close asChild>
              <button className="rounded-md p-1.5 hover:bg-white/15" title={tc("close")} aria-label={tc("close")}>
                <X className="size-5" />
              </button>
            </Dialog.Close>
          </div>
          <div className="min-h-0 flex-1 p-4">
            <ZoomableImage src={src} alt={name} onBackgroundClick={onClose} />
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
