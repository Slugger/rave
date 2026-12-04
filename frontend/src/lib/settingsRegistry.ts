/**
 * The settings: their tabs (grouped as in the settings sidebar), the links that
 * moved, and a declarative index of the settings that the search in Settings
 * finds. Each indexed setting names the tab it lives on and the id of its row,
 * which the tab's component puts on that row so a search result can scroll to it.
 *
 * Keep the labels here the same as the row labels in the components.
 */

export type SettingsTabId =
  | "appearance"
  | "reading"
  | "composing"
  | "mobile"
  | "search"
  | "notifications"
  | "identities"
  | "templates"
  | "filters"
  | "vacation"
  | "calendars"
  | "account"
  | "security"
  | "pgp"
  | "status";

/** Server features a tab or setting needs (see /api/health capabilities). */
export type SettingsRequirement = "pgp" | "password_change";

export interface SettingsTab {
  id: SettingsTabId;
  label: string;
  requires?: SettingsRequirement;
}

export interface SettingsGroup {
  label: string;
  tabs: SettingsTab[];
}

export const SETTINGS_GROUPS: SettingsGroup[] = [
  {
    label: "General",
    tabs: [
      { id: "appearance", label: "Appearance" },
      { id: "reading", label: "Reading" },
      { id: "composing", label: "Composing" },
      { id: "mobile", label: "Mobile" },
      { id: "search", label: "Search" },
      { id: "notifications", label: "Notifications" },
    ],
  },
  {
    label: "Mail",
    tabs: [
      { id: "identities", label: "Identities" },
      { id: "templates", label: "Templates" },
      { id: "filters", label: "Filters" },
      { id: "vacation", label: "Vacation" },
    ],
  },
  {
    label: "Calendar",
    tabs: [{ id: "calendars", label: "Calendars" }],
  },
  {
    label: "Account",
    tabs: [
      { id: "account", label: "Account" },
      { id: "security", label: "Security" },
      { id: "pgp", label: "PGP keys", requires: "pgp" },
      { id: "status", label: "Status" },
    ],
  },
];

export const DEFAULT_SETTINGS_TAB: SettingsTabId = "appearance";

/** Tabs that were renamed or split: old #/settings/<tab> links land here. */
export const LEGACY_SETTINGS_TABS: Record<string, SettingsTabId> = {
  display: "appearance",
};

const ALL_TABS: SettingsTab[] = SETTINGS_GROUPS.flatMap((g) => g.tabs);

export function settingsTab(id: string): SettingsTab | undefined {
  return ALL_TABS.find((t) => t.id === id);
}

/** A tab id from a URL, with moved tabs mapped to where they went. */
export function normalizeSettingsTab(tab: string | null | undefined): string | null {
  if (!tab) return null;
  return LEGACY_SETTINGS_TABS[tab] ?? tab;
}

/** The groups with the tabs this server offers. */
export function availableGroups(has: (r: SettingsRequirement) => boolean): SettingsGroup[] {
  return SETTINGS_GROUPS.map((g) => ({ ...g, tabs: g.tabs.filter((t) => !t.requires || has(t.requires)) })).filter(
    (g) => g.tabs.length > 0,
  );
}

export interface SettingsEntry {
  tab: SettingsTabId;
  /** Id of the setting's row (scrolled to and highlighted). */
  id: string;
  label: string;
  description?: string;
  /** Other words people search for. */
  keywords?: string[];
  requires?: SettingsRequirement;
}

export const SETTINGS_INDEX: SettingsEntry[] = [
  // Appearance
  { tab: "appearance", id: "setting-theme", label: "Theme", description: "Light, dark or match your system", keywords: ["dark mode", "light mode", "night", "colour scheme", "color scheme"] },
  { tab: "appearance", id: "setting-palette", label: "Colours", description: "A palette for light and dark mode", keywords: ["colors", "palette", "accent", "high contrast", "custom colour"] },
  { tab: "appearance", id: "setting-density", label: "Density", description: "Spacing of the message list", keywords: ["compact", "comfortable", "spacing", "rows"] },
  { tab: "appearance", id: "setting-animations", label: "Animations", description: "How much motion the interface uses", keywords: ["motion", "reduce motion", "effects"] },
  { tab: "appearance", id: "setting-date-format", label: "Date format", description: "How dates and times are written", keywords: ["iso", "date", "time", "24-hour", "clock"] },
  // Reading
  { tab: "reading", id: "setting-reading-pane", label: "Reading pane", description: "Where an opened message is shown", keywords: ["preview", "split", "layout", "right", "bottom"] },
  { tab: "reading", id: "setting-conversation-view", label: "Conversation view", description: "Group messages of a conversation", keywords: ["threads", "threading", "group"] },
  { tab: "reading", id: "setting-mark-read", label: "Mark as read", description: "When an opened message is marked as read", keywords: ["unread", "seen", "delay"] },
  // Composing
  { tab: "composing", id: "setting-compose-format", label: "Compose format", description: "Default format for new messages", keywords: ["html", "plain text", "rich text", "editor"] },
  { tab: "composing", id: "setting-undo-send", label: "Undo send", description: "Time to cancel a message after Send", keywords: ["delay", "cancel", "recall", "unsend"] },
  { tab: "composing", id: "setting-inserted-images", label: "Inserted images", description: "Size of large images put in a message", keywords: ["image size", "resize", "photos", "pictures"] },
  // Mobile
  { tab: "mobile", id: "setting-swipe-list", label: "Swipe actions", description: "Swiping a message in the list", keywords: ["swipe", "gesture", "archive", "phone"] },
  { tab: "mobile", id: "setting-swipe-reader", label: "Swipe in an open message", description: "Swiping an opened message", keywords: ["swipe", "gesture", "next message", "previous message", "phone"] },
  { tab: "mobile", id: "setting-mobile-nav", label: "Bottom navigation", description: "Tabs at the bottom of small screens", keywords: ["tab bar", "tabs", "navigation", "phone"] },
  { tab: "mobile", id: "setting-mobile-compose", label: "Compose button", description: "Floating button or a tab", keywords: ["floating", "fab", "new message", "phone"] },
  // Search
  { tab: "search", id: "setting-search-indexing", label: "Search indexing", description: "Headers only or full text", keywords: ["full text", "body", "deep index", "find"] },
  // Notifications
  { tab: "notifications", id: "setting-notifications", label: "Desktop notifications", description: "Notify when new mail arrives", keywords: ["push", "alerts", "new mail", "notify"] },
  { tab: "notifications", id: "setting-notification-sound", label: "Notification sound", keywords: ["sound", "audio", "ping"] },
  { tab: "notifications", id: "setting-notify-folders", label: "Notify for folders", description: "Which folders notify", keywords: ["folders", "inbox"] },
  { tab: "notifications", id: "setting-quiet-hours", label: "Quiet hours", description: "No notifications during a time window", keywords: ["do not disturb", "dnd", "night", "silent"] },
  { tab: "notifications", id: "setting-test-notification", label: "Test notification", keywords: ["test push", "try"] },
  // Mail
  { tab: "identities", id: "setting-identities", label: "Sender identities", description: "Addresses and names you send from", keywords: ["from", "alias", "address", "display name", "signature"] },
  { tab: "identities", id: "setting-identities", label: "Signatures", description: "Signature of each sender identity", keywords: ["signature", "sign off"] },
  { tab: "templates", id: "setting-templates", label: "Templates", description: "Canned replies for the compose toolbar", keywords: ["canned replies", "snippets", "boilerplate"] },
  { tab: "filters", id: "setting-filters", label: "Filter rules", description: "Act on incoming messages automatically", keywords: ["rules", "sieve", "sort", "move", "automatic"] },
  { tab: "vacation", id: "setting-vacation", label: "Vacation responder", description: "Automatic replies while you are away", keywords: ["out of office", "auto reply", "autoreply", "away", "holiday", "absence"] },
  // Calendar
  { tab: "calendars", id: "setting-week-start", label: "Week starts on", keywords: ["monday", "sunday", "first day"] },
  { tab: "calendars", id: "setting-week-numbers", label: "Week numbers", keywords: ["week number"] },
  { tab: "calendars", id: "setting-google-calendars", label: "Google accounts", description: "Calendars of your Google accounts", keywords: ["google calendar", "connect", "sync"] },
  // Account
  { tab: "account", id: "setting-accounts", label: "Mail accounts", description: "Signed-in accounts", keywords: ["add account", "switch account", "multiple"] },
  { tab: "account", id: "setting-sign-out", label: "Sign out", keywords: ["log out", "logout", "sign off"] },
  { tab: "account", id: "setting-shortcuts", label: "Keyboard shortcuts", keywords: ["hotkeys", "keys", "keyboard"] },
  { tab: "security", id: "setting-password", label: "Password", description: "Change your mailbox password", keywords: ["change password"], requires: "password_change" },
  { tab: "security", id: "setting-authenticator", label: "Authenticator app", description: "Two-factor authentication", keywords: ["2fa", "two-factor", "totp", "mfa", "otp", "one-time code"] },
  { tab: "security", id: "setting-passkeys", label: "Passkeys", description: "Sign in with a biometric or hardware key", keywords: ["webauthn", "fido", "yubikey", "touch id", "face id", "windows hello"] },
  { tab: "security", id: "setting-sessions", label: "Sessions", description: "Where you are signed in", keywords: ["devices", "signed in", "sign out everywhere", "logout", "browsers"] },
  { tab: "security", id: "setting-push-devices", label: "Push devices", description: "Devices that get notifications", keywords: ["notifications", "push", "phones"] },
  { tab: "pgp", id: "setting-pgp-keys", label: "PGP keys", description: "Encrypt and sign mail", keywords: ["openpgp", "gpg", "encryption", "sign"], requires: "pgp" },
  { tab: "status", id: "setting-sync-status", label: "Sync", description: "Connection to the mail server", keywords: ["idle", "connection", "imap", "background", "push status"] },
  { tab: "status", id: "setting-storage", label: "Storage", description: "Mailbox usage, database and search index", keywords: ["quota", "disk", "space", "size"] },
  { tab: "status", id: "setting-rebuild-index", label: "Rebuild search index", keywords: ["reindex", "search index"] },
  { tab: "status", id: "setting-clear-cache", label: "Clear local cache", keywords: ["cache", "reset", "offline"] },
  { tab: "status", id: "setting-version", label: "Version", keywords: ["about", "release notes", "changelog", "build"] },
];

const words = (s: string) => s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/**
 * Settings matching a search: every word typed must start a word of the
 * setting's label, description, keywords or tab name. The best matches (by the
 * label) come first.
 */
export function searchSettings(query: string, has: (r: SettingsRequirement) => boolean = () => true): SettingsEntry[] {
  const terms = words(query);
  if (terms.length === 0) return [];
  const scored: { entry: SettingsEntry; score: number; order: number }[] = [];
  SETTINGS_INDEX.forEach((entry, order) => {
    if (entry.requires && !has(entry.requires)) return;
    const tab = settingsTab(entry.tab);
    if (tab?.requires && !has(tab.requires)) return;
    const label = words(entry.label);
    const keywords = (entry.keywords ?? []).flatMap(words);
    const rest = [...words(entry.description ?? ""), ...words(tab?.label ?? "")];
    let score = 0;
    for (const term of terms) {
      if (label.some((w) => w.startsWith(term))) score += label[0].startsWith(term) ? 4 : 3;
      else if (keywords.some((w) => w === term)) score += 2.5;
      else if (keywords.some((w) => w.startsWith(term))) score += 2;
      else if (rest.some((w) => w.startsWith(term))) score += 1;
      else return;
    }
    scored.push({ entry, score, order });
  });
  return scored.sort((a, b) => b.score - a.score || a.order - b.order).map((s) => s.entry);
}
