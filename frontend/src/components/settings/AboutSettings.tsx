"use client";

import type { ReactNode } from "react";
import { BookOpen, Bug, Code, ExternalLink, Heart, Scale, ShieldCheck, Sparkles, Star } from "lucide-react";
import { useServerStatus } from "@/hooks/useStatus";
import { useTranslations } from "@/lib/i18n";
import { isNativeApp } from "@/lib/nativeBridge";
import { SettingsPage, SettingsRow, SettingsSection } from "./SettingsUi";
import { RELEASES_URL } from "./StatusSettings";

export const REPO_URL = "https://github.com/henrikekblad/rave";
export const DOCS_URL = "https://rave.sensnology.se/docs/";
export const ISSUES_URL = `${REPO_URL}/issues/new`;
export const LICENSE_URL = `${REPO_URL}/blob/main/LICENSE`;
export const SPONSOR_URL = "https://github.com/sponsors/henrikekblad";
export const PRIVACY_URL = "https://rave.sensnology.se/privacy";
const RAV_URL = "https://github.com/naust-mail/rav";
const OXI_URL = "https://github.com/c0h1b4/oxi";

/** The GitHub release page of a version ("0.6.0" → …/releases/tag/v0.6.0). */
export function releaseTagUrl(version: string): string {
  return `${RELEASES_URL}/tag/v${encodeURIComponent(version.replace(/^v/, ""))}`;
}

const linkClass = "inline-flex items-center gap-1 text-sm font-medium text-primary underline-offset-4 hover:underline";

/** A link out of Rave: a new tab (the Android app opens it in the browser). */
function External({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className={linkClass}>
      {children}
    </a>
  );
}

function LinkRow({ id, icon, label, description, href }: { id?: string; icon: ReactNode; label: string; description?: string; href: string }) {
  const t = useTranslations("settings.about");
  return (
    <SettingsRow
      id={id}
      label={
        <span className="inline-flex items-center gap-2">
          {icon}
          {label}
        </span>
      }
      description={description}
    >
      <External href={href}>
        {t("open")}
        <ExternalLink className="size-3.5" />
      </External>
    </SettingsRow>
  );
}

/** Settings → Help → About Rave: version, where to read and report, credits. */
export function AboutSettings() {
  const t = useTranslations("settings.about");
  const { data: status } = useServerStatus();
  const webVersion = process.env.NEXT_PUBLIC_APP_VERSION;
  const buildId = process.env.NEXT_PUBLIC_BUILD_ID;
  const version = status?.version ?? webVersion;
  // Google Play's payments policy does not allow links to donations outside
  // Play Billing inside an app, so the Android app (a WebView around this
  // page) leaves Sponsor out; browsers and the installed PWA show it.
  const showSponsor = !isNativeApp();
  const iconClass = "size-4 text-muted-foreground";

  return (
    <SettingsPage title={t("title")} description={t("description")}>
      <SettingsSection id="setting-about" card={false}>
        <div className="flex items-center gap-4">
          {/* eslint-disable-next-line @next/next/no-img-element -- a static export: no image optimisation */}
          <img src={`${process.env.NEXT_PUBLIC_BASE_PATH || ""}/icon.svg`} alt="" className="size-14" />
          <div className="min-w-0">
            <p className="text-xl font-semibold">Rave</p>
            <p className="text-sm text-muted-foreground">
              {t("version", { version: version ?? t("unknown") })}
              {webVersion && webVersion !== status?.version && status?.version && (
                <> · {t("webApp", { version: webVersion })}</>
              )}
            </p>
            {buildId && <p className="font-mono text-xs text-muted-foreground">{t("build", { id: buildId })}</p>}
          </div>
        </div>
      </SettingsSection>

      <SettingsSection id="setting-about-whats-new" title={t("whatsNew")}>
        {version && (
          <LinkRow
            icon={<Sparkles className={iconClass} />}
            label={t("thisRelease", { version })}
            description={t("thisReleaseDescription")}
            href={releaseTagUrl(version)}
          />
        )}
        <LinkRow icon={<Sparkles className={iconClass} />} label={t("allReleases")} description={t("allReleasesDescription")} href={RELEASES_URL} />
      </SettingsSection>

      <SettingsSection id="setting-about-links" title={t("links")}>
        <LinkRow icon={<BookOpen className={iconClass} />} label={t("docs")} description={t("docsDescription")} href={DOCS_URL} />
        <LinkRow icon={<Bug className={iconClass} />} label={t("report")} description={t("reportDescription")} href={ISSUES_URL} />
        <LinkRow icon={<Code className={iconClass} />} label={t("source")} description={t("sourceDescription")} href={REPO_URL} />
        <LinkRow icon={<Star className="size-4 fill-amber-400 text-amber-400" />} label={t("star")} description={t("starDescription")} href={REPO_URL} />
        {showSponsor && (
          <LinkRow
            id="setting-about-sponsor"
            icon={<Heart className="size-4 fill-pink-500 text-pink-500" />}
            label={t("sponsor")}
            description={t("sponsorDescription")}
            href={SPONSOR_URL}
          />
        )}
      </SettingsSection>

      <SettingsSection id="setting-about-license" title={t("licenseTitle")}>
        <p className="p-4 text-sm text-muted-foreground">
          {t.rich("credits", {
            rav: (c) => <External href={RAV_URL}>{c}</External>,
            oxi: (c) => <External href={OXI_URL}>{c}</External>,
          })}
        </p>
        <LinkRow icon={<Scale className={iconClass} />} label={t("license")} description={t("licenseDescription")} href={LICENSE_URL} />
        <LinkRow icon={<ShieldCheck className={iconClass} />} label={t("privacy")} description={t("privacyDescription")} href={PRIVACY_URL} />
      </SettingsSection>
    </SettingsPage>
  );
}
