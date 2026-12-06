"use client";

import { toast } from "sonner";
import { useRespondEvent } from "@/hooks/useCalendar";
import { useQueryClient } from "@tanstack/react-query";
import { cn } from "@/lib/utils";
import { useTranslations } from "@/lib/i18n";

const ANSWERS = [
  { value: "accepted", label: "yes" },
  { value: "tentative", label: "maybe" },
  { value: "declined", label: "no" },
] as const;

/**
 * Yes / Maybe / No for an invitation in an Outlook or CalDAV calendar: the
 * answer goes through the calendar (Outlook and scheduling CalDAV servers
 * tell the organizer; otherwise Rave mails the reply).
 */
export function InvitationAnswer({ id, current }: { id: string; current: string }) {
  const t = useTranslations("calendar.google");
  const respond = useRespondEvent();
  const qc = useQueryClient();
  const answer = (value: (typeof ANSWERS)[number]["value"]) =>
    respond.mutate(
      { id, response: value },
      {
        onSuccess: () => {
          toast.success(t("answerSent"));
          void qc.invalidateQueries({ queryKey: ["calendar-event", id] });
        },
        onError: (e) => toast.error(t("answerFailed", { error: e.message })),
      },
    );
  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="invitation-answer">
      <span className="text-xs text-muted-foreground">{t("going")}</span>
      {ANSWERS.map((a) => (
        <button
          key={a.value}
          type="button"
          disabled={respond.isPending}
          aria-pressed={current === a.value}
          onClick={() => answer(a.value)}
          className={cn(
            "rounded-md border px-3 py-1 text-xs font-medium transition-colors disabled:opacity-60",
            current === a.value ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-accent",
          )}
        >
          {t(`answers.${a.label}`)}
        </button>
      ))}
    </div>
  );
}
