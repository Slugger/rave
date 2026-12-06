"use client";

import { Check, ExternalLink, HelpCircle, Mail, Paperclip, Phone, Users, Video, X } from "lucide-react";
import { toast } from "sonner";
import { useGoogleEventDetails, useRespondEvent } from "@/hooks/useCalendar";
import { useUiStore } from "@/stores/useUiStore";
import { DEFAULT_VIEW, viewToHash } from "@/lib/urlState";
import { cn } from "@/lib/utils";
import { safeLink } from "@/lib/safeLink";
import { useTranslations } from "@/lib/i18n";

type Response = "accepted" | "tentative" | "declined" | "needsAction";

const RESPONSE_ICON: Record<Response, { icon: typeof Check; className: string }> = {
  accepted: { icon: Check, className: "text-green-600 dark:text-green-400" },
  tentative: { icon: HelpCircle, className: "text-amber-600 dark:text-amber-400" },
  declined: { icon: X, className: "text-red-600 dark:text-red-400" },
  needsAction: { icon: HelpCircle, className: "text-muted-foreground/50" },
};

const ANSWERS = [
  { value: "accepted", label: "yes" },
  { value: "tentative", label: "maybe" },
  { value: "declined", label: "no" },
] as const;

/**
 * More of a Google event than Rav stores itself: how to join (Meet, phone and
 * PIN), the guests and their answers, attachments, links to Google Calendar and
 * to the invitation mail, and Yes / Maybe / No for your own answer.
 */
export function GoogleEventExtras({ id, onClose }: { id: string; onClose: () => void }) {
  const t = useTranslations("calendar.google");
  const td = useTranslations("calendar.detail");
  const { data } = useGoogleEventDetails(id);
  const respond = useRespondEvent();
  const setViewMode = useUiStore((s) => s.setViewMode);
  if (!data) return null;

  const phones = data.conference?.entry_points.filter((e) => e.kind === "phone" && safeLink(e.uri, { tel: true })) ?? [];
  const video = data.conference?.entry_points.find((e) => e.kind === "video" && safeLink(e.uri));
  const answer = (value: (typeof ANSWERS)[number]["value"]) =>
    respond.mutate(
      { id, response: value },
      {
        onSuccess: () => toast.success(t("answerSent")),
        onError: (e) => toast.error(t("answerFailed", { error: e.message })),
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
          <a href={safeLink(video.uri) ?? undefined} target="_blank" rel="noopener noreferrer" className="truncate text-primary hover:underline">
            {data.conference?.name ? t("joinWith", { name: data.conference.name }) : td("joinMeeting")}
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
                <a href={safeLink(p.uri, { tel: true }) ?? undefined} className="text-primary hover:underline">
                  {p.label ?? p.uri.replace(/^tel:/, "")}
                </a>
                {p.pin && <span className="text-xs text-muted-foreground"> · {t("pin", { pin: p.pin })}</span>}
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
              const response: Response = g.response in RESPONSE_ICON ? (g.response as Response) : "needsAction";
              const r = RESPONSE_ICON[response];
              const Icon = r.icon;
              const status = t(`status.${response}`);
              return (
                <div key={g.email} className="flex items-center gap-1.5" title={t("guestStatus", { guest: g.email, status })}>
                  <Icon className={cn("size-3.5 shrink-0", r.className)} aria-label={status} />
                  <span className="truncate">{g.name || g.email}</span>
                  {g.organizer && <span className="text-xs text-muted-foreground">{t("organizer")}</span>}
                  {g.is_self && !g.organizer && <span className="text-xs text-muted-foreground">{t("you")}</span>}
                  {g.optional && <span className="text-xs text-muted-foreground">{t("optional")}</span>}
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
              <a key={a.url} href={safeLink(a.url) ?? undefined} target="_blank" rel="noopener noreferrer" className="block truncate text-primary hover:underline">
                {a.title}
              </a>
            ))}
          </div>
        </div>
      )}

      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
        {data.invitation && (
          <button type="button" onClick={openInvitation} className="inline-flex items-center gap-1 text-primary hover:underline">
            <Mail className="size-3.5" /> {t("invitationMail")}
          </button>
        )}
        {safeLink(data.html_link) && (
          <a href={safeLink(data.html_link) ?? undefined} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">
            <ExternalLink className="size-3.5" /> {t("openInGoogle")}
          </a>
        )}
      </div>

      {data.my_response && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-muted-foreground">{t("going")}</span>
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
              {t(`answers.${a.label}`)}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
