"use client";

import { Bell, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useTranslations } from "@/lib/i18n";
import { useServerCapability } from "@/hooks/usePgp";

interface NotificationBannerProps {
  onEnable: () => void;
  onDismiss: () => void;
}

export function NotificationBanner({ onEnable, onDismiss }: NotificationBannerProps) {
  const t = useTranslations("shell");
  // No push in the public demo (it would collect push endpoints).
  const demo = useServerCapability("demo", false);
  if (demo) return null;
  return (
    <div className="fixed top-0 left-0 right-0 z-50 flex items-center gap-3 border-b border-border bg-accent/50 px-4 py-2 backdrop-blur-sm">
      <Bell className="size-4 shrink-0 text-primary" />
      <p className="flex-1 text-sm text-foreground">
        {t("notificationBanner")}
      </p>
      <Button size="xs" onClick={onEnable}>
        {t("enableNotifications")}
      </Button>
      <Button variant="ghost" size="icon-xs" onClick={onDismiss} aria-label={t("dismiss")}>
        <X className="size-3.5" />
      </Button>
    </div>
  );
}
