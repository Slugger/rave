"use client";

import { useCallback, useState } from "react";
import { Plus, Pencil, Trash2, Star, Check, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SettingsLoading, SettingsPage, SettingsSection, fieldLabelClass, inputClass } from "./SettingsUi";
import { toast } from "sonner";
import dynamic from "next/dynamic";
import {
  useIdentities,
  useCreateIdentity,
  useUpdateIdentity,
  useDeleteIdentity,
} from "@/hooks/useIdentities";
import type { Identity } from "@/types/identity";
import { cn } from "@/lib/utils";
import { sanitizeHtml } from "@/lib/sanitize";
import { useTranslations } from "@/lib/i18n";
import { useServerCapability } from "@/hooks/usePgp";
import { useFetchAccounts } from "@/hooks/useFetchAccounts";
import { SendThroughForm, sendThroughSummary } from "./SendThrough";

const RichTextEditor = dynamic(
  () => import("@/components/mail/RichTextEditor").then((mod) => mod.RichTextEditor),
  { ssr: false }
);

const handleSignatureImageUpload = async (file: File): Promise<string | null> => {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(file);
  });
};

interface IdentityFormData {
  email: string;
  display_name: string;
  signature_html: string;
  is_default: boolean;
}

const emptyForm: IdentityFormData = {
  email: "",
  display_name: "",
  signature_html: "",
  is_default: false,
};

function IdentityForm({
  initial,
  onSave,
  onCancel,
  saving,
}: {
  initial: IdentityFormData;
  onSave: (data: IdentityFormData) => void;
  onCancel: () => void;
  saving: boolean;
}) {
  const [form, setForm] = useState<IdentityFormData>(initial);
  const t = useTranslations("settings.identities");
  const tc = useTranslations("common");

  return (
    <div className="space-y-4 rounded-lg border border-border bg-accent/30 p-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="identity-email" className={fieldLabelClass}>
            {t("email")}
          </label>
          <input
            id="identity-email"
            type="email"
            value={form.email}
            onChange={(e) => setForm({ ...form, email: e.target.value })}
            className={inputClass}
            placeholder={t("emailPlaceholder")}
          />
        </div>
        <div>
          <label htmlFor="identity-name" className={fieldLabelClass}>
            {t("displayName")}
          </label>
          <input
            id="identity-name"
            type="text"
            value={form.display_name}
            onChange={(e) => setForm({ ...form, display_name: e.target.value })}
            className={inputClass}
            placeholder={t("displayNamePlaceholder")}
          />
        </div>
      </div>
      <div>
        <label className={fieldLabelClass}>
          {t("signature")}
        </label>
        <div className="rounded-md border border-border bg-background">
          <RichTextEditor
            content={form.signature_html}
            onChange={(html) => setForm({ ...form, signature_html: html })}
            onImageUpload={handleSignatureImageUpload}
            placeholder={t("signaturePlaceholder")}
            compact
          />
        </div>
        {form.signature_html && (
          <div className="mt-2">
            <label className={fieldLabelClass}>
              {t("preview")}
            </label>
            <div
              className="rounded-md border border-border bg-background px-3 py-2 prose prose-sm dark:prose-invert max-w-none text-xs"
              dangerouslySetInnerHTML={{ __html: sanitizeHtml(form.signature_html) }}
            />
          </div>
        )}
      </div>
      <div className="flex items-center gap-2">
        <input
          type="checkbox"
          id="is-default"
          checked={form.is_default}
          onChange={(e) => setForm({ ...form, is_default: e.target.checked })}
          className="size-4 rounded border-border"
        />
        <label htmlFor="is-default" className="text-sm text-muted-foreground">
          {t("setDefault")}
        </label>
      </div>
      <div className="flex items-center gap-2">
        <button
          onClick={() => onSave(form)}
          disabled={saving || !form.email.trim()}
          className={cn(
            "inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-sm font-medium transition-colors",
            "bg-primary text-primary-foreground hover:bg-primary/90",
            "disabled:cursor-not-allowed disabled:opacity-50",
          )}
        >
          {saving ? (
            <Loader2 className="size-4 animate-spin" />
          ) : (
            <Check className="size-4" />
          )}
          {tc("save")}
        </button>
        <button
          onClick={onCancel}
          className="rounded-lg px-4 py-2 text-sm text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          {tc("cancel")}
        </button>
      </div>
    </div>
  );
}

export function IdentitySettings() {
  const { data: identities, isLoading } = useIdentities();
  const createIdentity = useCreateIdentity();
  const updateIdentity = useUpdateIdentity();
  const deleteIdentity = useDeleteIdentity();

  const [showAddForm, setShowAddForm] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [sendThroughId, setSendThroughId] = useState<number | null>(null);
  const identitySmtp = useServerCapability("identity_smtp", false);
  const fetchEnabled = useServerCapability("fetch_accounts", false);
  const { data: fetchData } = useFetchAccounts();
  const accountName = (id: number | null | undefined) =>
    fetchEnabled ? fetchData?.accounts.find((a) => a.id === id)?.name : undefined;
  const t = useTranslations("settings.identities");
  const tc = useTranslations("common");

  const handleCreate = useCallback(
    (data: IdentityFormData) => {
      createIdentity.mutate(
        {
          email: data.email,
          display_name: data.display_name || undefined,
          signature_html: data.signature_html || undefined,
          is_default: data.is_default || undefined,
        },
        {
          onSuccess: () => {
            toast.success(t("created"));
            setShowAddForm(false);
          },
          onError: (e) => toast.error(t("createFailed", { error: e.message })),
        },
      );
    },
    [createIdentity, t],
  );

  const handleUpdate = useCallback(
    (id: number, data: IdentityFormData) => {
      updateIdentity.mutate(
        {
          id,
          data: {
            email: data.email,
            display_name: data.display_name,
            signature_html: data.signature_html,
            is_default: data.is_default,
          },
        },
        {
          onSuccess: () => {
            toast.success(t("updated"));
            setEditingId(null);
          },
          onError: (e) => toast.error(t("updateFailed", { error: e.message })),
        },
      );
    },
    [updateIdentity, t],
  );

  const handleDelete = useCallback(
    (identity: Identity) => {
      if (identity.is_default) {
        toast.error(t("cannotDeleteDefault"));
        return;
      }
      deleteIdentity.mutate(identity.id, {
        onSuccess: () => toast.success(t("deleted")),
        onError: (e) => toast.error(t("deleteFailed", { error: e.message })),
      });
    },
    [deleteIdentity, t],
  );

  if (isLoading) return <SettingsLoading label={t("loading")} />;

  return (
    <SettingsPage
      title={t("title")}
      description={t("description")}
      actions={
        !showAddForm && (
          <Button variant="outline" size="sm" onClick={() => setShowAddForm(true)}>
            <Plus className="size-4" />
            {t("add")}
          </Button>
        )
      }
    >
      {showAddForm && (
        <IdentityForm
          initial={emptyForm}
          onSave={handleCreate}
          onCancel={() => setShowAddForm(false)}
          saving={createIdentity.isPending}
        />
      )}

      <SettingsSection id="setting-identities" title={t("section")}>
        {identities?.map((identity) =>
          editingId === identity.id ? (
            <div key={identity.id} className="p-4">
              <IdentityForm
                initial={{
                  email: identity.email,
                  display_name: identity.display_name,
                  signature_html: identity.signature_html,
                  is_default: identity.is_default,
                }}
                onSave={(data) => handleUpdate(identity.id, data)}
                onCancel={() => setEditingId(null)}
                saving={updateIdentity.isPending}
              />
            </div>
          ) : (
            <div key={identity.id}>
            <div className="flex items-center justify-between gap-3 p-4">
              <div className="flex min-w-0 items-center gap-3">
                {identity.is_default && <Star className="size-4 shrink-0 fill-primary text-primary" aria-label={t("default")} />}
                <div className="min-w-0">
                  <div className="truncate text-sm font-medium">
                    {identity.display_name ? `${identity.display_name} <${identity.email}>` : identity.email}
                  </div>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {[
                      identity.is_default ? t("default") : null,
                      identity.signature_html ? t("hasSignature") : t("noSignature"),
                      identitySmtp ? sendThroughSummary(identity, t, accountName(identity.smtp?.account_id)) : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                {identitySmtp && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setSendThroughId(sendThroughId === identity.id ? null : identity.id)}
                    aria-label={t("sendThroughFor", { name: identity.email })}
                  >
                    {t("sendThrough")}
                  </Button>
                )}
                <button
                  type="button"
                  onClick={() => setEditingId(identity.id)}
                  className="rounded-md p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground"
                  title={tc("edit")}
                  aria-label={t("editItem", { name: identity.email })}
                >
                  <Pencil className="size-4" />
                </button>
                <button
                  type="button"
                  onClick={() => handleDelete(identity)}
                  disabled={identity.is_default}
                  className="rounded-md p-1.5 text-muted-foreground hover:bg-accent hover:text-destructive disabled:cursor-not-allowed disabled:opacity-30"
                  title={identity.is_default ? t("cannotDeleteDefaultTitle") : tc("delete")}
                  aria-label={t("deleteItem", { name: identity.email })}
                >
                  <Trash2 className="size-4" />
                </button>
              </div>
            </div>
            {sendThroughId === identity.id && (
              <div className="px-4 pb-4">
                <SendThroughForm identity={identity} onDone={() => setSendThroughId(null)} />
              </div>
            )}
            </div>
          ),
        )}
      </SettingsSection>
    </SettingsPage>
  );
}
