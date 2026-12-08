"use client";

import { useCallback } from "react";
import { useServerCapability } from "@/hooks/usePgp";
import { printEmail } from "@/lib/print-email";
import { remoteContentKey, useRemoteContentStore } from "@/stores/useRemoteContentStore";
import { remoteImageView } from "@/lib/remoteImages";
import type { MessageDetail } from "@/types/message";

/**
 * Print a message as the reader shows it: remote content only when the user
 * allowed it for this message or their remote image setting does (and not
 * around the image proxy).
 */
export function usePrintMessage(): (message: MessageDetail) => void {
  const imageProxy = useServerCapability("image_proxy", false);
  const allowed = useRemoteContentStore((s) => s.allowed);
  return useCallback(
    (message: MessageDetail) => {
      const view = remoteImageView(message.remote_images, allowed.has(remoteContentKey(message.folder_name, message.uid)), imageProxy);
      printEmail(
        { subject: message.subject, html: message.html, text: message.text },
        { allowRemote: !view.blockRemote, imageProxy, blockProxied: view.blockProxied },
      );
    },
    [allowed, imageProxy],
  );
}
