"use client";

import { useState } from "react";
import { Check, Loader2, Pencil, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import dynamic from "next/dynamic";
import {
  useCreateTemplate,
  useDeleteTemplate,
  useTemplates,
  useUpdateTemplate,
  type Template,
} from "@/hooks/useTemplates";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { SettingsLoading, SettingsPage, SettingsSection, fieldLabelClass, inputClass } from "./SettingsUi";

const RichTextEditor = dynamic(
  () => import("@/components/mail/RichTextEditor").then((mod) => mod.RichTextEditor),
  { ssr: false },
);

/** Images in a template are kept in it as data, like signature images. */
const imageAsDataUrl = (file: File): Promise<string | null> =>
  new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(file);
  });

interface TemplateForm {
  name: string;
  subject: string;
  body_html: string;
}

const emptyForm: TemplateForm = { name: "", subject: "", body_html: "" };


function TemplateEditor({
  initial,
  onSave,
  onCancel,
  saving,
}: {
  initial: TemplateForm;
  onSave: (form: TemplateForm) => void;
  onCancel: () => void;
  saving: boolean;
}) {
  const [form, setForm] = useState<TemplateForm>(initial);

  return (
    <div className="space-y-4 rounded-lg border border-border bg-accent/30 p-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="template-name" className={fieldLabelClass}>
            Name
          </label>
          <input
            id="template-name"
            value={form.name}
            maxLength={100}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            className={inputClass}
            placeholder="Thanks for your order"
          />
        </div>
        <div>
          <label htmlFor="template-subject" className={fieldLabelClass}>
            Subject (optional)
          </label>
          <input
            id="template-subject"
            value={form.subject}
            maxLength={500}
            onChange={(e) => setForm({ ...form, subject: e.target.value })}
            className={inputClass}
            placeholder="Used when the message has no subject yet"
          />
        </div>
      </div>
      <div>
        <label className={fieldLabelClass}>Text</label>
        <div className="rounded-md border border-border bg-background">
          <RichTextEditor
            content={form.body_html}
            onChange={(html) => setForm((f) => ({ ...f, body_html: html }))}
            onImageUpload={imageAsDataUrl}
            placeholder="Hi {first_name}, …"
            compact
          />
        </div>
        <p className="mt-1 text-xs text-muted-foreground">
          <code>{"{name}"}</code> and <code>{"{first_name}"}</code> are replaced with the name of the first
          recipient when it is known.
        </p>
      </div>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => onSave(form)}
          disabled={saving || !form.name.trim()}
          className={cn(
            "inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-sm font-medium transition-colors",
            "bg-primary text-primary-foreground hover:bg-primary/90",
            "disabled:cursor-not-allowed disabled:opacity-50",
          )}
        >
          {saving ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />}
          Save
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="rounded-lg px-4 py-2 text-sm text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          Cancel
        </button>
      </div>
    </div>
  );
}

/** Settings → Templates: the canned replies offered by the compose editor. */
export function TemplateSettings() {
  const { data: templates, isLoading } = useTemplates();
  const createTemplate = useCreateTemplate();
  const updateTemplate = useUpdateTemplate();
  const deleteTemplate = useDeleteTemplate();
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);

  const create = (form: TemplateForm) =>
    createTemplate.mutate(
      { name: form.name, subject: form.subject, body_html: form.body_html },
      {
        onSuccess: () => {
          toast.success("Template created");
          setAdding(false);
        },
        onError: (e) => toast.error(`Failed to create: ${e.message}`),
      },
    );

  const update = (id: number, form: TemplateForm) =>
    updateTemplate.mutate(
      { id, name: form.name, subject: form.subject, body_html: form.body_html },
      {
        onSuccess: () => {
          toast.success("Template updated");
          setEditingId(null);
        },
        onError: (e) => toast.error(`Failed to update: ${e.message}`),
      },
    );

  const remove = (t: Template) => {
    if (!window.confirm(`Delete the template "${t.name}"?`)) return;
    deleteTemplate.mutate(t.id, {
      onSuccess: () => toast.success("Template deleted"),
      onError: (e) => toast.error(`Failed to delete: ${e.message}`),
    });
  };

  if (isLoading) return <SettingsLoading label="Loading templates..." />;

  return (
    <SettingsPage
      title="Templates"
      description="Canned replies, inserted from the Templates button in the compose toolbar."
      actions={
        !adding && (
          <Button variant="outline" size="sm" onClick={() => setAdding(true)}>
            <Plus className="size-4" />
            Add template
          </Button>
        )
      }
    >
      {adding && (
        <TemplateEditor initial={emptyForm} onSave={create} onCancel={() => setAdding(false)} saving={createTemplate.isPending} />
      )}

      <SettingsSection id="setting-templates" title="Your templates">
        {!adding && templates?.length === 0 && (
          <p className="p-4 text-sm text-muted-foreground">
            No templates yet. Add one here, or use “Save as template…” in the compose toolbar.
          </p>
        )}
        {templates?.map((t) =>
          editingId === t.id ? (
            <div key={t.id} className="p-4">
              <TemplateEditor
                initial={{ name: t.name, subject: t.subject, body_html: t.body_html }}
                onSave={(form) => update(t.id, form)}
                onCancel={() => setEditingId(null)}
                saving={updateTemplate.isPending}
              />
            </div>
          ) : (
            <div key={t.id} className="flex items-center justify-between gap-3 p-4">
              <div className="min-w-0">
                <div className="truncate text-sm font-medium">{t.name}</div>
                {t.subject && <p className="mt-0.5 truncate text-xs text-muted-foreground">Subject: {t.subject}</p>}
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  onClick={() => setEditingId(t.id)}
                  className="rounded-md p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground"
                  title="Edit"
                  aria-label={`Edit ${t.name}`}
                >
                  <Pencil className="size-4" />
                </button>
                <button
                  type="button"
                  onClick={() => remove(t)}
                  className="rounded-md p-1.5 text-muted-foreground hover:bg-accent hover:text-destructive"
                  title="Delete"
                  aria-label={`Delete ${t.name}`}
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
