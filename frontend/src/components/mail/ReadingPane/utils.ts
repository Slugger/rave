import { formatFileSize as fmtSize, formatRelative } from "@/lib/i18n/format";

/** Format bytes as human-readable file size, in the language shown. */
export function formatFileSize(bytes: number): string {
  return fmtSize(bytes);
}

/** "Just now", "5 minutes ago", "Yesterday" or the date and time, in the language shown. */
export function humanizeDate(iso: string): string {
  return formatRelative(iso);
}
