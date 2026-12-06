import { translate } from "@/lib/i18n/runtime";

/**
 * A short name for the browser and system in a user agent string, as shown in
 * Settings → Security → Sessions: "Firefox on Linux", "Safari on iPhone".
 */
export function describeUserAgent(ua: string): string {
  const t = translate("settings.sessions.agent");
  if (!ua.trim()) return t("unknownBrowser");
  const browser = (() => {
    if (/Edg(e|A|iOS)?\//.test(ua)) return "Edge";
    if (/OPR\/|Opera/.test(ua)) return "Opera";
    if (/SamsungBrowser\//.test(ua)) return "Samsung Internet";
    if (/Firefox\/|FxiOS\//.test(ua)) return "Firefox";
    if (/Chrome\/|CriOS\//.test(ua)) return "Chrome";
    if (/Safari\//.test(ua) && /Version\//.test(ua)) return "Safari";
    if (/curl|Wget|python|okhttp/i.test(ua)) return t("script");
    return t("browser");
  })();
  const system = (() => {
    if (/iPhone/.test(ua)) return "iPhone";
    if (/iPad/.test(ua)) return "iPad";
    if (/Android/.test(ua)) return "Android";
    if (/Windows/.test(ua)) return "Windows";
    if (/CrOS/.test(ua)) return "ChromeOS";
    if (/Mac OS X|Macintosh/.test(ua)) return "macOS";
    if (/Linux/.test(ua)) return "Linux";
    return null;
  })();
  return system ? t("browserOnSystem", { browser, system }) : browser;
}

/** Whether a user agent is a phone or tablet (for the icon). */
export function isMobileUserAgent(ua: string): boolean {
  return /iPhone|iPad|Android|Mobile/.test(ua);
}

/** A push service host as a name: "Google (Chrome, Android)" etc. */
export function describePushService(host: string, name?: string): string {
  const t = translate("settings.sessions.agent");
  // A device running the Android app (see the backend's native_push).
  if (host === "app") return name ? t("appDevice", { name }) : t("raveApp");
  if (host.endsWith("googleapis.com")) return t("chromeOrAndroid");
  if (host.endsWith("mozilla.com")) return "Firefox";
  if (host.endsWith("push.apple.com")) return t("safariOrIphone");
  if (host.endsWith("notify.windows.com")) return t("browserOnSystem", { browser: "Edge", system: "Windows" });
  return host || t("unknownService");
}
