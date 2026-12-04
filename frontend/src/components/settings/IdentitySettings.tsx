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

  return (
    <div className="space-y-4 rounded-lg border border-border bg-accent/30 p-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="identity-email" className={fieldLabelClass}>
            Email address
          </label>
          <input
            id="identity-email"
            type="email"
            value={form.email}
            onChange={(e) => setForm({ ...form, email: e.target.value })}
            className={inputClass}
            placeholder="you@example.com"
          />
        </div>
        <div>
          <label htmlFor="identity-name" className={fieldLabelClass}>
            Display name
          </label>
          <input
            id="identity-name"
            type="text"
            value={form.display_name}
            onChange={(e) => setForm({ ...form, display_name: e.target.value })}
            className={inputClass}
            placeholder="Your Name"
          />
        </div>
      </div>
      <div>
        <label className={fieldLabelClass}>
          Signature
        </label>
        <div className="rounded-md border border-border bg-background">
          <RichTextEditor
            content={form.signature_html}
            onChange={(html) => setForm({ ...form, signature_html: html })}
            onImageUpload={handleSignatureImageUpload}
            placeholder="Best regards, Your Name"
            compact
          />
        </div>
        {form.signature_html && (
          <div className="mt-2">
            <label className={fieldLabelClass}>
              Preview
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
          Set as default identity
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
          Save
        </button>
        <button
          onClick={onCancel}
          className="rounded-lg px-4 py-2 text-sm text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          Cancel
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
            toast.success("Identity created");
            setShowAddForm(false);
          },
          onError: (e) => toast.error(`Failed to create: ${e.message}`),
        },
      );
    },
    [createIdentity],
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
            toast.success("Identity updated");
            setEditingId(null);
          },
          onError: (e) => toast.error(`Failed to update: ${e.message}`),
        },
      );
    },
    [updateIdentity],
  );

  const handleDelete = useCallback(
    (identity: Identity) => {
      if (identity.is_default) {
        toast.error("Cannot delete the default identity");
        return;
      }
      deleteIdentity.mutate(identity.id, {
        onSuccess: () => toast.success("Identity deleted"),
        onError: (e) => toast.error(`Failed to delete: ${e.message}`),
      });
    },
    [deleteIdentity],
  );

  if (isLoading) return <SettingsLoading label="Loading identities..." />;

  return (
    <SettingsPage
      title="Identities"
      description="The addresses and names you send from, each with its own signature."
      actions={
        !showAddForm && (
          <Button variant="outline" size="sm" onClick={() => setShowAddForm(true)}>
            <Plus className="size-4" />
            Add identity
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

      <SettingsSection id="setting-identities" title="Sender identities">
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
            <div key={identity.id} className="flex items-center justify-between gap-3 p-4">
              <div className="flex min-w-0 items-center gap-3">
                {identity.is_default && <Star className="size-4 shrink-0 fill-primary text-primary" aria-label="Default" />}
                <div className="min-w-0">
                  <div className="truncate text-sm font-medium">
                    {identity.display_name ? `${identity.display_name} <${identity.email}>` : identity.email}
                  </div>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {[identity.is_default ? "Default" : null, identity.signature_html ? "Has signature" : "No signature"]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  onClick={() => setEditingId(identity.id)}
                  className="rounded-md p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground"
                  title="Edit"
                  aria-label={`Edit ${identity.email}`}
                >
                  <Pencil className="size-4" />
                </button>
                <button
                  type="button"
                  onClick={() => handleDelete(identity)}
                  disabled={identity.is_default}
                  className="rounded-md p-1.5 text-muted-foreground hover:bg-accent hover:text-destructive disabled:cursor-not-allowed disabled:opacity-30"
                  title={identity.is_default ? "Cannot delete default identity" : "Delete"}
                  aria-label={`Delete ${identity.email}`}
                >
                  <Trash2 className="size-4" />
                </button>
              </div>
            </div>
          ),
        )}
      </SettingsSection>
    </SettingsPage>
  );
}
