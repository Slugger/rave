"use client";

import { Check, ExternalLink, HelpCircle, Mail, Paperclip, Phone, Users, Video, X } from "lucide-react";
import { toast } from "sonner";
import { useGoogleEventDetails, useRespondEvent } from "@/hooks/useCalendar";
import { useUiStore } from "@/stores/useUiStore";
import { DEFAULT_VIEW, viewToHash } from "@/lib/urlState";
import { cn } from "@/lib/utils";

const RESPONSE_ICON: Record<string, { icon: typeof Check; className: string; label: string }> = {
  accepted: { icon: Check, className: "text-green-600 dark:text-green-400", label: "Accepted" },
  tentative: { icon: HelpCircle, className: "text-amber-600 dark:text-amber-400", label: "Maybe" },
  declined: { icon: X, className: "text-red-600 dark:text-red-400", label: "Declined" },
  needsAction: { icon: HelpCircle, className: "text-muted-foreground/50", label: "Not answered" },
};

const ANSWERS = [
  { value: "accepted", label: "Yes" },
  { value: "tentative", label: "Maybe" },
  { value: "declined", label: "No" },
] as const;

/**
 * More of a Google event than Rav stores itself: how to join (Meet, phone and
 * PIN), the guests and their answers, attachments, links to Google Calendar and
 * to the invitation mail, and Yes / Maybe / No for your own answer.
 */
export function GoogleEventExtras({ id, onClose }: { id: string; onClose: () => void }) {
  const { data } = useGoogleEventDetails(id);
  const respond = useRespondEvent();
  const setViewMode = useUiStore((s) => s.setViewMode);
  if (!data) return null;

  const phones = data.conference?.entry_points.filter((e) => e.kind === "phone") ?? [];
  const video = data.conference?.entry_points.find((e) => e.kind === "video");
  const answer = (value: (typeof ANSWERS)[number]["value"]) =>
    respond.mutate(
      { id, response: value },
      {
        onSuccess: () => toast.success("Answer sent"),
        onError: (e) => toast.error(`Could not answer: ${e.message}`),
      },
    );

  const openInvitation = () => {
    if (!data.invitation) return;
    onClose();
    setViewMode("mail");
    window.location.hash = viewToHash({ ...DEFAULT_VIEW, folder: data.invitation.folder, uid: data.invitation.uid });
  };

  return (
    <div className="space-y-3">
      {video && (
        <div className="flex items-center gap-2 text-sm">
          <Video className="size-4 shrink-0 text-muted-foreground" />
          <a href={video.uri} target="_blank" rel="noopener noreferrer" className="truncate text-primary hover:underline">
            {data.conference?.name ? `Join ${data.conference.name}` : "Join meeting"}
          </a>
          {video.label && <span className="truncate text-xs text-muted-foreground">{video.label}</span>}
        </div>
      )}

      {phones.length > 0 && (
        <div className="flex items-start gap-2 text-sm">
          <Phone className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          <div className="space-y-0.5">
            {phones.map((p) => (
              <div key={p.uri}>
                <a href={p.uri} className="text-primary hover:underline">
                  {p.label ?? p.uri.replace(/^tel:/, "")}
                </a>
                {p.pin && <span className="text-xs text-muted-foreground"> · PIN {p.pin}</span>}
              </div>
            ))}
          </div>
        </div>
      )}

      {data.guests.length > 0 && (
        <div className="flex items-start gap-2 text-sm">
          <Users className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          <div className="min-w-0 space-y-0.5">
            {data.guests.map((g) => {
              const r = RESPONSE_ICON[g.response] ?? RESPONSE_ICON.needsAction;
              const Icon = r.icon;
              return (
                <div key={g.email} className="flex items-center gap-1.5" title={`${g.email} – ${r.label}`}>
                  <Icon className={cn("size-3.5 shrink-0", r.className)} />
                  <span className="truncate">{g.name || g.email}</span>
                  {g.organizer && <span className="text-xs text-muted-foreground">organizer</span>}
                  {g.is_self && !g.organizer && <span className="text-xs text-muted-foreground">you</span>}
                  {g.optional && <span className="text-xs text-muted-foreground">optional</span>}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {data.attachments.length > 0 && (
        <div className="flex items-start gap-2 text-sm">
          <Paperclip className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          <div className="min-w-0 space-y-0.5">
            {data.attachments.map((a) => (
              <a key={a.url} href={a.url} target="_blank" rel="noopener noreferrer" className="block truncate text-primary hover:underline">
                {a.title}
              </a>
            ))}
          </div>
        </div>
      )}

      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
        {data.invitation && (
          <button type="button" onClick={openInvitation} className="inline-flex items-center gap-1 text-primary hover:underline">
            <Mail className="size-3.5" /> Invitation mail
          </button>
        )}
        {data.html_link && (
          <a href={data.html_link} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">
            <ExternalLink className="size-3.5" /> Open in Google Calendar
          </a>
        )}
      </div>

      {data.my_response && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-muted-foreground">Going?</span>
          {ANSWERS.map((a) => (
            <button
              key={a.value}
              type="button"
              disabled={respond.isPending}
              onClick={() => answer(a.value)}
              className={cn(
                "rounded-md border px-3 py-1 text-xs font-medium transition-colors disabled:opacity-60",
                data.my_response === a.value
                  ? "border-primary bg-primary text-primary-foreground"
                  : "border-border hover:bg-accent",
              )}
            >
              {a.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
