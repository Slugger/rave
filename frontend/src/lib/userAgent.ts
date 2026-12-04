/**
 * A short name for the browser and system in a user agent string, as shown in
 * Settings → Security → Sessions: "Firefox on Linux", "Safari on iPhone".
 */
export function describeUserAgent(ua: string): string {
  if (!ua.trim()) return "Unknown browser";
  const browser = (() => {
    if (/Edg(e|A|iOS)?\//.test(ua)) return "Edge";
    if (/OPR\/|Opera/.test(ua)) return "Opera";
    if (/SamsungBrowser\//.test(ua)) return "Samsung Internet";
    if (/Firefox\/|FxiOS\//.test(ua)) return "Firefox";
    if (/Chrome\/|CriOS\//.test(ua)) return "Chrome";
    if (/Safari\//.test(ua) && /Version\//.test(ua)) return "Safari";
    if (/curl|Wget|python|okhttp/i.test(ua)) return "Script";
    return "Browser";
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
  return system ? `${browser} on ${system}` : browser;
}

/** Whether a user agent is a phone or tablet (for the icon). */
export function isMobileUserAgent(ua: string): boolean {
  return /iPhone|iPad|Android|Mobile/.test(ua);
}

/** A push service host as a name: "Google (Chrome, Android)" etc. */
export function describePushService(host: string): string {
  if (host.endsWith("googleapis.com")) return "Chrome or Android";
  if (host.endsWith("mozilla.com")) return "Firefox";
  if (host.endsWith("push.apple.com")) return "Safari or iPhone";
  if (host.endsWith("notify.windows.com")) return "Edge on Windows";
  return host || "Unknown service";
}
