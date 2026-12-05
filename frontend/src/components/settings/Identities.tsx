"use client";

import { useState } from "react";
import dynamic from "next/dynamic";
import { Check, Loader2, Pencil, Send, Star, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useCreateIdentity, useDeleteIdentity, useUpdateIdentity } from "@/hooks/useIdentities";
import { useServerCapability } from "@/hooks/usePgp";
import { useFetchAccounts } from "@/hooks/useFetchAccounts";
import { sanitizeHtml } from "@/lib/sanitize";
import { useTranslations } from "@/lib/i18n";
import type { Identity } from "@/types/identity";
import { CheckRow, fieldLabelClass, inputClass } from "./SettingsUi";
import { SendThroughForm, sendThroughSummary } from "./SendThrough";

const RichTextEditor = dynamic(() => import("@/components/mail/RichTextEditor").then((mod) => mod.RichTextEditor), {
  ssr: false,
});

const handleSignatureImageUpload = async (file: File): Promise<string | null> =>
  new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(file);
  });

export interface IdentityFormData {
  email: string;
  display_name: string;
  signature_html: string;
  is_default: boolean;
  reply_to: string;
}

export const emptyIdentity: IdentityFormData = { email: "", display_name: "", signature_html: "", is_default: false, reply_to: "" };

export function identityFormData(i: Identity): IdentityFormData {
  return {
    email: i.email,
    display_name: i.display_name,
    signature_html: i.signature_html,
    is_default: i.is_default,
    reply_to: i.reply_to ?? "",
  };
}

/** Sender name, address, Reply-To and signature of one identity. */
export function IdentityForm({
  initial,
  onSave,
  onCancel,
  saving,
  fixedEmail = false,
}: {
  initial: IdentityFormData;
  onSave: (data: IdentityFormData) => void;
  onCancel: () => void;
  saving: boolean;
  /** The address is the connected account's own: shown, not edited. */
  fixedEmail?: boolean;
}) {
  const [form, setForm] = useState<IdentityFormData>(initial);
  const t = useTranslations("settings.identities");
  const tc = useTranslations("common");
  const set = (patch: Partial<IdentityFormData>) => setForm((f) => ({ ...f, ...patch }));

  return (
    <div className="space-y-4 rounded-lg border border-border bg-accent/30 p-4" data-testid="identity-form">
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="identity-name" className={fieldLabelClass}>
            {t("displayName")}
          </label>
          <input
            id="identity-name"
            type="text"
            value={form.display_name}
            onChange={(e) => set({ display_name: e.target.value })}
            className={inputClass}
            placeholder={t("displayNamePlaceholder")}
          />
        </div>
        <div>
          <label htmlFor="identity-email" className={fieldLabelClass}>
            {t("email")}
          </label>
          <input
            id="identity-email"
            type="email"
            value={form.email}
            readOnly={fixedEmail}
            onChange={(e) => set({ email: e.target.value })}
            className={`${inputClass} ${fixedEmail ? "bg-muted/50 text-muted-foreground" : ""}`}
            placeholder={t("emailPlaceholder")}
          />
        </div>
        <div className="sm:col-span-2">
          <label htmlFor="identity-reply-to" className={fieldLabelClass}>
            {t("replyTo")}
          </label>
          <input
            id="identity-reply-to"
            type="email"
            value={form.reply_to}
            onChange={(e) => set({ reply_to: e.target.value })}
            className={inputClass}
            placeholder={t("replyToPlaceholder")}
          />
        </div>
      </div>
      <div>
        <span className={fieldLabelClass}>{t("signature")}</span>
        <div className="rounded-md border border-border bg-background">
          <RichTextEditor
            content={form.signature_html}
            onChange={(html) => set({ signature_html: html })}
            onImageUpload={handleSignatureImageUpload}
            placeholder={t("signaturePlaceholder")}
            compact
          />
        </div>
        {form.signature_html && (
          <div className="mt-2">
            <span className={fieldLabelClass}>{t("preview")}</span>
            <div
              className="prose prose-sm max-w-none rounded-md border border-border bg-background px-3 py-2 text-xs dark:prose-invert"
              dangerouslySetInnerHTML={{ __html: sanitizeHtml(form.signature_html) }}
            />
          </div>
        )}
      </div>
      <div className="rounded-md border border-border bg-background px-3">
        <CheckRow checked={form.is_default} onChange={() => set({ is_default: !form.is_default })}>
          {t("setDefault")}
        </CheckRow>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" onClick={() => onSave(form)} disabled={saving || !form.email.trim()}>
          {saving ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />}
          {tc("save")}
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel}>
          {tc("cancel")}
        </Button>
      </div>
    </div>
  );
}

/** Saving an identity (new or changed), with the usual toasts. */
export function useSaveIdentity() {
  const t = useTranslations("settings.identities");
  const create = useCreateIdentity();
  const update = useUpdateIdentity();
  const save = (id: number | null, data: IdentityFormData, accountId: number | null, done: () => void) => {
    const body = {
      email: data.email.trim(),
      display_name: data.display_name,
      signature_html: data.signature_html,
      is_default: data.is_default,
      reply_to: data.reply_to.trim(),
    };
    if (id == null) {
      create.mutate(
        { ...body, account_id: accountId },
        {
          onSuccess: () => {
            toast.success(t("created"));
            done();
          },
          onError: (e) => toast.error(t("createFailed", { error: e.message })),
        },
      );
    } else {
      update.mutate(
        { id, data: body },
        {
          onSuccess: () => {
            toast.success(t("updated"));
            done();
          },
          onError: (e) => toast.error(t("updateFailed", { error: e.message })),
        },
      );
    }
  };
  return { save, saving: create.isPending || update.isPending };
}

/** One line under an identity: default, signature, Reply-To, how it sends. */
export function identitySummary(
  identity: Identity,
  t: ReturnType<typeof useTranslations<"settings.identities">>,
  sending: string | null,
): string {
  return [
    identity.is_default ? t("default") : null,
    identity.signature_html ? t("hasSignature") : t("noSignature"),
    identity.reply_to ? t("replyToShort", { address: identity.reply_to }) : null,
    sending,
  ]
    .filter(Boolean)
    .join(" · ");
}

/**
 * An identity as a row: name and address, a summary, and buttons to edit it,
 * choose how it sends (`sendThrough`) and delete it.
 */
export function IdentityRow({ identity, sendThrough = true, fixedEmail = false }: { identity: Identity; sendThrough?: boolean; fixedEmail?: boolean }) {
  const t = useTranslations("settings.identities");
  const tc = useTranslations("common");
  const [open, setOpen] = useState<"edit" | "send" | null>(null);
  const identitySmtp = useServerCapability("identity_smtp", false);
  const fetchEnabled = useServerCapability("fetch_accounts", false);
  const { data: fetchData } = useFetchAccounts();
  const remove = useDeleteIdentity();
  const { save, saving } = useSaveIdentity();
  const accountName = fetchEnabled ? fetchData?.accounts.find((a) => a.id === identity.smtp?.account_id)?.name : undefined;

  const del = () => {
    if (identity.is_default) {
      toast.error(t("cannotDeleteDefault"));
      return;
    }
    if (!window.confirm(t("confirmDelete", { email: identity.email }))) return;
    remove.mutate(identity.id, {
      onSuccess: () => toast.success(t("deleted")),
      onError: (e) => toast.error(t("deleteFailed", { error: e.message })),
    });
  };

  if (open === "edit") {
    return (
      <div className="p-3">
        <IdentityForm
          initial={identityFormData(identity)}
          fixedEmail={fixedEmail}
          saving={saving}
          onCancel={() => setOpen(null)}
          onSave={(data) => save(identity.id, data, identity.account_id ?? null, () => setOpen(null))}
        />
      </div>
    );
  }

  return (
    <div data-testid="identity-row">
      <div className="flex flex-wrap items-center justify-between gap-3 p-4">
        <div className="flex min-w-0 flex-1 basis-48 items-center gap-3">
          {identity.is_default && <Star className="size-4 shrink-0 fill-primary text-primary" aria-label={t("default")} />}
          <div className="min-w-0">
            <div className="truncate text-sm font-medium">
              {identity.display_name ? `${identity.display_name} <${identity.email}>` : identity.email}
            </div>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {identitySummary(identity, t, identitySmtp && sendThrough ? sendThroughSummary(identity, t, accountName) : null)}
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {identitySmtp && sendThrough && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setOpen(open === "send" ? null : "send")}
              aria-label={t("sendThroughFor", { name: identity.email })}
            >
              <Send className="size-4" />
              <span className="max-sm:sr-only">{t("sendThrough")}</span>
            </Button>
          )}
          <Button type="button" variant="ghost" size="icon" onClick={() => setOpen("edit")} title={tc("edit")} aria-label={t("editItem", { name: identity.email })}>
            <Pencil className="size-4" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={del}
            disabled={identity.is_default}
            title={identity.is_default ? t("cannotDeleteDefaultTitle") : tc("delete")}
            aria-label={t("deleteItem", { name: identity.email })}
          >
            <Trash2 className="size-4" />
          </Button>
        </div>
      </div>
      {open === "send" && (
        <div className="px-4 pb-4">
          <SendThroughForm identity={identity} onDone={() => setOpen(null)} />
        </div>
      )}
    </div>
  );
}
