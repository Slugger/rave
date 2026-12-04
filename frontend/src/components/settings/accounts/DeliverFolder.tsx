"use client";

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { decodeImapUtf7, encodeImapUtf7 } from "@/lib/imapUtf7";
import { useTranslations } from "@/lib/i18n";
import type { FoldersResponse } from "@/types/folder";
import { inputClass, selectClass } from "../SettingsUi";

const NEW = "\u0000new";

/** Folders a message can be put in (not the special ones fetched mail never belongs in). */
function folderNames(data: FoldersResponse | undefined): string[] {
  const skip = ["\\junk", "\\trash", "\\sent", "\\drafts", "\\noselect", "\\all"];
  return (data?.folders ?? [])
    .filter((f) => !f.attributes.some((a) => skip.includes(a.toLowerCase())) && f.name.toUpperCase() !== "INBOX")
    .map((f) => f.name)
    .sort((a, b) => decodeImapUtf7(a).localeCompare(decodeImapUtf7(b)));
}

/**
 * "Deliver to folder": the Inbox, a folder of the mailbox here, or a new one
 * (created on the first delivery). `value` and `onChange` use IMAP names.
 */
export function DeliverFolderPicker({
  id,
  value,
  onChange,
  disabled,
}: {
  id: string;
  value: string | null;
  onChange: (folder: string | null) => void;
  disabled?: boolean;
}) {
  const t = useTranslations("settings.accounts");
  const queryClient = useQueryClient();
  const folders = folderNames(queryClient.getQueryData<FoldersResponse>(["folders"]));
  const known = value == null || folders.includes(value);
  const [typing, setTyping] = useState(!known);
  const [draft, setDraft] = useState(value && !known ? decodeImapUtf7(value) : "");

  const commit = () => {
    const name = draft.trim();
    onChange(name ? encodeImapUtf7(name) : null);
  };

  return (
    <div className="flex flex-wrap items-center gap-2">
      <select
        id={id}
        aria-label={t("deliverTo")}
        disabled={disabled}
        value={typing ? NEW : (value ?? "")}
        onChange={(e) => {
          if (e.target.value === NEW) {
            setTyping(true);
            setDraft("");
            return;
          }
          setTyping(false);
          onChange(e.target.value || null);
        }}
        className={`${selectClass} min-w-40 py-2`}
      >
        <option value="">{t("inbox")}</option>
        {folders.map((f) => (
          <option key={f} value={f}>
            {decodeImapUtf7(f)}
          </option>
        ))}
        <option value={NEW}>{t("newFolder")}</option>
      </select>
      {typing && (
        <input
          aria-label={t("folderName")}
          value={draft}
          disabled={disabled}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => e.key === "Enter" && commit()}
          placeholder={t("folderNamePlaceholder")}
          className={`${inputClass} w-44`}
        />
      )}
    </div>
  );
}
