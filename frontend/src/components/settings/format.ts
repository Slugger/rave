import { appLocale } from "@/lib/dateLocale";

/** Bytes as "512 kB", "3.4 MB", "1.2 GB". */
export function formatSize(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} kB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(2)} GB`;
}

/** A date and time (Unix seconds), in the chosen date format. */
export function formatDateTime(unix: number): string {
  return new Date(unix * 1000).toLocaleString(appLocale(), { dateStyle: "medium", timeStyle: "short" });
}

/** "Just now", "5 min ago", "3 h ago", or the date and time. */
export function formatAgo(unix: number, now: number = Date.now() / 1000): string {
  const s = Math.max(0, now - unix);
  if (s < 60) return "Just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 24 * 3600) return `${Math.floor(s / 3600)} h ago`;
  return formatDateTime(unix);
}
