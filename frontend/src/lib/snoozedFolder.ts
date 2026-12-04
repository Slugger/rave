/** Name of the folder snoozed mail waits in, until the server says otherwise. */
export const DEFAULT_SNOOZED_FOLDER = "Snoozed";

let knownSnoozedFolder: string | null = null;

/**
 * Name of Rave's Snoozed folder as the server last reported it (GET /snooze;
 * it may sit under a parent, `INBOX.Snoozed`), or the default before it has.
 * formatFolderName labels this folder, and no other folder called "Snoozed",
 * in the language shown.
 */
export function snoozedFolderName(): string {
  return knownSnoozedFolder ?? DEFAULT_SNOOZED_FOLDER;
}

/** Called by useSnoozes with the server's answer (null: no folder yet). */
export function rememberSnoozedFolder(name: string | null): void {
  knownSnoozedFolder = name;
}
