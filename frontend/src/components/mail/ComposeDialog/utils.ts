import { formatFileSize as fmtSize } from "@/lib/i18n/format";
import { randomUUID } from "@/lib/uuid";

/** Count the total number of recipients across To, Cc, Bcc fields. */
export function countRecipients(...fields: string[]): number {
  return fields.reduce(
    (count, field) =>
      count +
      field
        .split(",")
        .map((s) => s.trim())
        .filter((s) => s.length > 0).length,
    0,
  );
}

/** Format bytes as human-readable file size, in the language shown. */
export function formatFileSize(bytes: number): string {
  return fmtSize(bytes);
}

/** Strip HTML tags to produce a plain-text fallback. */
export function stripHtml(html: string): string {
  const doc = new DOMParser().parseFromString(html, "text/html");
  return doc.body.textContent ?? "";
}

/** Generate a UUID v4 (crypto-based). */
export function generateId(): string {
  return randomUUID();
}
