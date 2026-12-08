"use client";

import { useState } from "react";
import { X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useRemoteImageSettings, useUpdateRemoteImages } from "@/hooks/useRemoteImages";
import { normalizeSenderEntry } from "@/lib/remoteImages";
import { useTranslations } from "@/lib/i18n";
import type { RemoteImagesMode } from "@/types/generated/RemoteImagesMode";
import { SettingsRow, SettingsSection, inputClass, selectClass } from "./SettingsUi";

const MODES: RemoteImagesMode[] = ["proxy", "known", "never"];

/**
 * Settings → Reading → Privacy: remote images in mail (see the server's
 * remote_images module). Through the image proxy, only from contacts and
 * allowed senders (with the allow list kept here), or never by themselves.
 */
export function RemoteImagesSection() {
  const t = useTranslations("settings.reading");
  const tc = useTranslations("common");
  const { data } = useRemoteImageSettings();
  const update = useUpdateRemoteImages();
  const [entry, setEntry] = useState("");
  const [invalid, setInvalid] = useState(false);

  if (!data) return null;

  const labels: Record<RemoteImagesMode, string> = {
    proxy: t("remoteImagesProxy"),
    known: t("remoteImagesKnown"),
    never: t("remoteImagesNever"),
  };
  const failed = (e: Error) => toast.error(t("remoteImagesSaveFailed", { error: e.message }));

  const add = () => {
    const normalized = normalizeSenderEntry(entry);
    if (!normalized) {
      setInvalid(true);
      return;
    }
    update.mutate(
      { senders: [...data.senders, normalized] },
      {
        onSuccess: () => {
          setEntry("");
          setInvalid(false);
        },
        onError: failed,
      },
    );
  };
  const remove = (gone: string) => update.mutate({ senders: data.senders.filter((s) => s !== gone) }, { onError: failed });

  return (
    <SettingsSection title={t("privacySection")}>
      <div>
        <SettingsRow id="setting-remote-images" label={t("remoteImages")} description={t("remoteImagesDescription")}>
          <select
            aria-label={t("remoteImages")}
            value={data.mode}
            onChange={(e) => update.mutate({ mode: e.target.value as RemoteImagesMode }, { onError: failed })}
            className={selectClass}
          >
            {MODES.map((m) => (
              // Without the proxy "through the proxy" would block anyway: not offered (kept if stored).
              <option key={m} value={m} disabled={m === "proxy" && !data.proxy_available}>
                {labels[m]}
              </option>
            ))}
          </select>
        </SettingsRow>
        {!data.proxy_available && <p className="-mt-2 px-4 pb-3 text-xs text-muted-foreground">{t("remoteImagesNoProxy")}</p>}
        {data.mode === "known" && (
          <fieldset className="-mt-2 px-4 pb-4">
            <legend className="mb-2 text-xs text-muted-foreground">{t("remoteImagesKnownHint")}</legend>
            <form
              className="flex flex-wrap items-center gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                add();
              }}
            >
              <input
                type="text"
                inputMode="email"
                aria-label={t("allowedSenders")}
                aria-invalid={invalid}
                placeholder={t("allowedSendersPlaceholder")}
                value={entry}
                onChange={(e) => {
                  setEntry(e.target.value);
                  setInvalid(false);
                }}
                className={`${inputClass} max-w-xs`}
              />
              <Button type="submit" variant="outline" size="sm" disabled={!entry.trim() || update.isPending}>
                {tc("add")}
              </Button>
            </form>
            {invalid && <p className="mt-1 text-xs text-destructive">{t("allowedSendersInvalid")}</p>}
            {data.senders.length === 0 ? (
              <p className="mt-2 text-xs text-muted-foreground">{t("allowedSendersEmpty")}</p>
            ) : (
              <ul aria-label={t("allowedSenders")} className="mt-2 flex flex-col gap-1">
                {data.senders.map((s) => (
                  <li key={s} className="flex items-center gap-2 text-sm">
                    <span className="flex-1 truncate">{s}</span>
                    <button
                      type="button"
                      aria-label={t("allowedSendersRemove", { entry: s })}
                      onClick={() => remove(s)}
                      className="rounded p-0.5 text-muted-foreground hover:text-destructive"
                    >
                      <X className="size-3.5" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </fieldset>
        )}
      </div>
    </SettingsSection>
  );
}
