"use client";

import { getImageSizePref, setImageSizePref, type ImageSize } from "@/lib/imageResize";
import { getDateFormat, setDateFormat, type DateFormat } from "@/lib/dateLocale";
import { useCallback, useState } from "react";
import {
  Code2,
  FileText,
  Keyboard,
  Loader2,
  Monitor,
  Moon,
  PanelBottom,
  PanelRight,
  Search,
  Sun,
  Square,
} from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  useDisplayPreferences,
  useUpdateDisplayPreferences,
  parseMobileNavTabs,
} from "@/hooks/useDisplayPreferences";
import { runThemeSpreadTransition } from "@/lib/motion/theme-spread";
import { useUiStore } from "@/stores/useUiStore";
import type { ThemeMode } from "@/stores/useUiStore";
import type { AnimationMode } from "@/lib/motion/config";
import { cn } from "@/lib/utils";
import { PalettePicker } from "./PalettePicker";
import { useLayoutPrefs } from "@/hooks/useLayoutPrefs";
import { applyConversationView } from "@/lib/layoutPrefs";

/** Mark-as-read choices: seconds, 0 = when opened, -1 = never. */
const MARK_READ_OPTIONS: { value: string; label: string }[] = [
  { value: "0", label: "On open" },
  { value: "2", label: "2s" },
  { value: "5", label: "5s" },
  { value: "10", label: "10s" },
  { value: "-1", label: "Never" },
];
import {
  DEFAULT_SWIPE_LEFT,
  DEFAULT_SWIPE_RIGHT,
  parseSwipeAction,
  SWIPE_ACTION_LABELS,
  SWIPE_ACTIONS,
  DEFAULT_READER_SWIPE_LEFT,
  DEFAULT_READER_SWIPE_RIGHT,
  parseReaderSwipeAction,
  READER_SWIPE_ACTION_LABELS,
  READER_SWIPE_ACTIONS,
} from "@/lib/swipe";

function SegmentedControl<T extends string>({
  label,
  description,
  value,
  options,
  onChange,
}: {
  label: string;
  description: string;
  value: T;
  options: { value: T; label: string; icon?: React.ReactNode }[];
  onChange: (value: T) => void;
}) {
  return (
    <div className="flex items-center justify-between rounded-lg border border-border p-4">
      <div>
        <div className="text-sm font-medium">{label}</div>
        <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>
      </div>
      <div className="flex rounded-lg border border-border bg-muted/50 p-0.5">
        {options.map((opt) => (
          <button
            key={opt.value}
            type="button"
            onClick={() => onChange(opt.value)}
            className={cn(
              "flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors",
              value === opt.value
                ? "bg-background text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {opt.icon}
            {opt.label}
          </button>
        ))}
      </div>
    </div>
  );
}

export function DisplaySettings() {
  const { data: prefs, isLoading } = useDisplayPreferences();
  const [imageSize, setImageSize] = useState<ImageSize | "ask">(() => getImageSizePref());
  const [dateFormat, setDateFormatState] = useState<DateFormat>(() => getDateFormat());
  const updatePrefs = useUpdateDisplayPreferences();
  const setDensity = useUiStore((s) => s.setDensity);
  const setTheme = useUiStore((s) => s.setTheme);
  const setComposeFormat = useUiStore((s) => s.setComposeFormat);
  const effectiveAnimationMode = useUiStore((s) => s.effectiveAnimationMode);
  const layout = useLayoutPrefs();
  const queryClient = useQueryClient();

  const handleDensityChange = useCallback(
    (density: "compact" | "comfortable") => {
      setDensity(density);
      updatePrefs.mutate(
        { density },
        { onError: (e) => toast.error(`Failed to update: ${e.message}`) },
      );
    },
    [setDensity, updatePrefs],
  );

  const handleThemeChange = useCallback(
    (theme: ThemeMode) => {
      runThemeSpreadTransition({
        mode: effectiveAnimationMode,
        trigger: "explicit",
        applyTheme: () => setTheme(theme),
        nextTheme: theme,
      });
      updatePrefs.mutate(
        { theme },
        { onError: (e) => toast.error(`Failed to update: ${e.message}`) },
      );
    },
    [effectiveAnimationMode, setTheme, updatePrefs],
  );

  const handleComposeFormatChange = useCallback(
    (compose_format: "html" | "text") => {
      setComposeFormat(compose_format);
      updatePrefs.mutate(
        { compose_format },
        { onError: (e) => toast.error(`Failed to update: ${e.message}`) },
      );
    },
    [setComposeFormat, updatePrefs],
  );

  const handleAnimationModeChange = useCallback(
    (animation_mode: AnimationMode) => {
      updatePrefs.mutate(
        { animation_mode },
        { onError: (e) => toast.error(`Failed to update: ${e.message}`) },
      );
    },
    [updatePrefs],
  );

  const handleReset = useCallback(() => {
    setDensity("comfortable");
    setTheme("system");
    setComposeFormat("html");
    useUiStore.getState().setReadingPane("right");
    useUiStore.getState().setMarkReadDelay(0);
    applyConversationView(queryClient, true);
    updatePrefs.mutate(
      {
        density: "comfortable",
        theme: "system",
        language: "en",
        compose_format: "html",
        animation_mode: null,
        deep_index: false,
        mobile_nav_tabs: null,
        mobile_compose: null,
        swipe_right: DEFAULT_SWIPE_RIGHT,
        swipe_left: DEFAULT_SWIPE_LEFT,
        reader_swipe_right: DEFAULT_READER_SWIPE_RIGHT,
        reader_swipe_left: DEFAULT_READER_SWIPE_LEFT,
        palette: "rave",
        reading_pane: "right",
        conversation_view: true,
        mark_read_delay: 0,
      },
      { onError: (e) => toast.error(`Failed to reset: ${e.message}`) },
    );
  }, [setDensity, setTheme, setComposeFormat, updatePrefs, queryClient]);

  if (isLoading) {
    return (
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" />
        Loading display settings...
      </div>
    );
  }

  if (!prefs) return null;

  return (
    <div className="max-w-2xl space-y-6">
      <div>
        <h2 className="text-base font-semibold">Display</h2>
        <p className="mt-0.5 text-sm text-muted-foreground">
          Customize the appearance and layout of the app.
        </p>
      </div>

      <div className="space-y-3">
        <SegmentedControl
          label="Density"
          description="Controls the spacing of the message list"
          value={prefs.density}
          options={[
            { value: "compact", label: "Compact" },
            { value: "comfortable", label: "Comfortable" },
          ]}
          onChange={handleDensityChange}
        />

        <SegmentedControl
          label="Theme"
          description="Choose light, dark, or match your system"
          value={prefs.theme}
          options={[
            { value: "light", label: "Light", icon: <Sun className="size-3.5" /> },
            { value: "dark", label: "Dark", icon: <Moon className="size-3.5" /> },
            { value: "system", label: "System", icon: <Monitor className="size-3.5" /> },
          ]}
          onChange={handleThemeChange}
        />

        <PalettePicker prefs={prefs} />

        <SegmentedControl
          label="Animations"
          description="Choose how much motion to use in the interface"
          value={prefs.animation_mode ?? "medium"}
          options={[
            { value: "rich", label: "Rich" },
            { value: "medium", label: "Medium" },
            { value: "subtle", label: "Subtle" },
            { value: "off", label: "Off" },
          ]}
          onChange={handleAnimationModeChange}
        />

      </div>

      <div className="space-y-3">
        <div>
          <h3 className="text-sm font-semibold">Reading</h3>
          <p className="mt-0.5 text-xs text-muted-foreground">
            How messages are listed and opened (all devices).
          </p>
        </div>
        <SegmentedControl
          label="Reading pane"
          description="Where an opened message is shown. Phones always show it full screen."
          value={prefs.reading_pane ?? "right"}
          options={[
            { value: "right", label: "Right", icon: <PanelRight className="size-3.5" /> },
            { value: "bottom", label: "Bottom", icon: <PanelBottom className="size-3.5" /> },
            { value: "off", label: "Off", icon: <Square className="size-3.5" /> },
          ]}
          onChange={layout.setReadingPane}
        />
        <SegmentedControl
          label="Conversation view"
          description="Group messages of the same conversation into one row"
          value={prefs.conversation_view === false ? "off" : "on"}
          options={[
            { value: "on", label: "On" },
            { value: "off", label: "Off" },
          ]}
          onChange={(v) => layout.setConversationView(v === "on")}
        />
        <SegmentedControl
          label="Mark as read"
          description="When an opened message is marked as read. Moving on before then leaves it unread."
          value={String(prefs.mark_read_delay ?? 0)}
          options={MARK_READ_OPTIONS}
          onChange={(v) => layout.setMarkReadDelay(Number(v))}
        />
      </div>

      <div className="space-y-3">
        <div>
          <h3 className="text-sm font-semibold">Composing</h3>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Options for writing and sending messages.
          </p>
        </div>
        <SegmentedControl
          label="Compose format"
          description="Default format for new emails"
          value={prefs.compose_format}
          options={[
            { value: "html", label: "HTML", icon: <Code2 className="size-3.5" /> },
            { value: "text", label: "Plain text", icon: <FileText className="size-3.5" /> },
          ]}
          onChange={handleComposeFormatChange}
        />
        <SegmentedControl
          label="Undo send delay"
          description="Window to cancel a send after clicking Send"
          value={String(prefs.undo_send_delay ?? 5) as "0" | "5" | "10" | "30"}
          options={[
            { value: "0", label: "None" },
            { value: "5", label: "5s" },
            { value: "10", label: "10s" },
            { value: "30", label: "30s" },
          ]}
          onChange={(v) =>
            updatePrefs.mutate(
              { undo_send_delay: Number(v) },
              { onError: (e) => toast.error(`Failed to update: ${e.message}`) },
            )
          }
        />
        <SegmentedControl
          label="Date format"
          description="How dates and times are written (all devices)"
          value={dateFormat}
          options={[
            { value: "browser", label: "Browser" },
            { value: "iso", label: "ISO 2026-12-03 14:00" },
          ]}
          onChange={(v) => {
            setDateFormatState(v);
            // Saved with the account, so every device follows; then redraw
            // everything, as dates are formatted when they are drawn.
            updatePrefs.mutate(
              { date_format: v },
              {
                onSuccess: () => {
                  setDateFormat(v);
                  window.location.reload();
                },
                onError: (e) => toast.error(`Failed to update: ${e.message}`),
              },
            );
          }}
        />
        <SegmentedControl
          label="Inserted images"
          description="Size of large images put in a message (this device)"
          value={imageSize}
          options={[
            { value: "ask", label: "Ask" },
            { value: "small", label: "S" },
            { value: "medium", label: "M" },
            { value: "large", label: "L" },
            { value: "original", label: "Original" },
          ]}
          onChange={(v) => {
            setImageSizePref(v);
            setImageSize(v);
          }}
        />
      </div>

      <div className="space-y-3">
        <div>
          <h3 className="text-sm font-semibold">Search</h3>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Controls how messages are indexed for search.
          </p>
        </div>
        <SegmentedControl
          label="Search indexing"
          description="Full text downloads message bodies for search (uses more bandwidth)"
          value={prefs.deep_index ? "on" : "off"}
          options={[
            { value: "off", label: "Headers only", icon: <Search className="size-3.5" /> },
            { value: "on", label: "Full text", icon: <Search className="size-3.5" /> },
          ]}
          onChange={(v) =>
            updatePrefs.mutate(
              { deep_index: v === "on" },
              { onError: (e) => toast.error(`Failed to update: ${e.message}`) },
            )
          }
        />
      </div>

      <SwipeSection prefs={prefs} updatePrefs={updatePrefs} />

      <MobileNavSection prefs={prefs} updatePrefs={updatePrefs} />

      <button
        type="button"
        onClick={handleReset}
        className="text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
      >
        Reset to defaults
      </button>
    </div>
  );
}

/** What swiping a message row does on a phone. */
function SwipeSection({
  prefs,
  updatePrefs,
}: {
  prefs: NonNullable<ReturnType<typeof useDisplayPreferences>["data"]>;
  updatePrefs: ReturnType<typeof useUpdateDisplayPreferences>;
}) {
  const options = (actions: readonly string[], labels: Record<string, string>) =>
    actions.map((a) => ({ value: a, label: labels[a] }));
  const listOptions = options(SWIPE_ACTIONS, SWIPE_ACTION_LABELS);
  const readerOptions = options(READER_SWIPE_ACTIONS, READER_SWIPE_ACTION_LABELS);
  const sides = [
    { key: "swipe_right", label: "Swipe right", value: parseSwipeAction(prefs.swipe_right, DEFAULT_SWIPE_RIGHT), options: listOptions },
    { key: "swipe_left", label: "Swipe left", value: parseSwipeAction(prefs.swipe_left, DEFAULT_SWIPE_LEFT), options: listOptions },
    {
      key: "reader_swipe_right",
      label: "Swipe right (open message)",
      value: parseReaderSwipeAction(prefs.reader_swipe_right, DEFAULT_READER_SWIPE_RIGHT),
      options: readerOptions,
    },
    {
      key: "reader_swipe_left",
      label: "Swipe left (open message)",
      value: parseReaderSwipeAction(prefs.reader_swipe_left, DEFAULT_READER_SWIPE_LEFT),
      options: readerOptions,
    },
  ] as const;

  return (
    <div className="space-y-3">
      <div>
        <h3 className="text-sm font-semibold">Swipe actions</h3>
        <p className="mt-0.5 text-xs text-muted-foreground">
          What swiping a message in the list, or an open message, does on a phone or other small
          touch screen. Archive deletes instead when the account has no archive folder; previous
          and next follow the order of the list.
        </p>
      </div>
      <div className="divide-y divide-border rounded-lg border border-border">
        {sides.map((side) => (
          <label key={side.key} className="flex items-center justify-between gap-4 p-4">
            <span className="text-sm font-medium">{side.label}</span>
            <select
              value={side.value}
              onChange={(e) =>
                updatePrefs.mutate(
                  { [side.key]: e.target.value },
                  { onError: (err) => toast.error(`Failed to update: ${err.message}`) },
                )
              }
              className="rounded-md border border-border bg-background px-2 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary/50"
            >
              {side.options.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
        ))}
      </div>
    </div>
  );
}

const OPTIONAL_TABS = ["calendar", "contacts", "search", "compose"] as const;
type OptionalTab = (typeof OPTIONAL_TABS)[number];

function MobileNavSection({
  prefs,
  updatePrefs,
}: {
  prefs: ReturnType<typeof useDisplayPreferences>["data"];
  updatePrefs: ReturnType<typeof useUpdateDisplayPreferences>;
}) {
  if (!prefs) return null;

  const enabledTabs = parseMobileNavTabs(prefs.mobile_nav_tabs);
  const composeMode = prefs.mobile_compose ?? "fab";

  const handleTabToggle = (tab: OptionalTab) => {
    const isCompose = tab === "compose";
    if (isCompose) {
      // Toggle compose in tabs vs FAB
      const newMode = composeMode === "tab" ? "fab" : "tab";
      updatePrefs.mutate(
        { mobile_compose: newMode },
        { onError: (e) => toast.error(`Failed to update: ${e.message}`) },
      );
      return;
    }

    const next = enabledTabs.includes(tab)
      ? enabledTabs.filter((t) => t !== tab)
      : [...enabledTabs, tab];

    updatePrefs.mutate(
      { mobile_nav_tabs: JSON.stringify(next) },
      { onError: (e) => toast.error(`Failed to update: ${e.message}`) },
    );
  };

  // Max 3 optional tabs (compose counts if it's in tabs)
  const optionalCount = enabledTabs.filter((t) => t !== "compose").length + (composeMode === "tab" ? 1 : 0);
  const atMax = optionalCount >= 3;

  return (
    <div className="space-y-3">
      <div>
        <h3 className="text-sm font-semibold">Mobile navigation</h3>
        <p className="mt-0.5 text-xs text-muted-foreground">
          Configure the bottom navigation on small screens.
        </p>
      </div>

      <div className="rounded-lg border border-border p-4">
        <div className="mb-3">
          <div className="text-sm font-medium">Tab items</div>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Mail is always first. Choose up to 3 additional tabs.
          </p>
        </div>
        <div className="divide-y divide-border">
          {OPTIONAL_TABS.map((tab) => {
            const isCompose = tab === "compose";
            const checked = isCompose ? composeMode === "tab" : enabledTabs.includes(tab);
            const disabled = !checked && atMax;

            return (
              <button
                key={tab}
                type="button"
                role="checkbox"
                aria-checked={checked}
                disabled={disabled}
                onClick={() => handleTabToggle(tab)}
                className={cn(
                  "flex w-full items-center gap-3 py-2 text-left transition-colors",
                  disabled ? "cursor-not-allowed opacity-40" : "cursor-pointer",
                )}
              >
                <span className={cn(
                  "flex size-4 shrink-0 items-center justify-center rounded border transition-colors",
                  checked
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-muted-foreground/40 bg-transparent",
                  !disabled && !checked && "hover:border-primary",
                )}>
                  {checked && (
                    <svg className="size-3" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M2.5 6l2.5 2.5 4.5-5" />
                    </svg>
                  )}
                </span>
                <span className="text-sm capitalize">{tab}</span>
                {isCompose && (
                  <span className="ml-auto text-xs text-muted-foreground">removes floating button</span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      <div className="mt-6 rounded-lg border border-border p-4">
        <div className="flex items-center gap-3">
          <Keyboard className="size-4 shrink-0 text-muted-foreground" />
          <div className="min-w-0 flex-1">
            <div className="text-sm font-medium">Keyboard shortcuts</div>
            <p className="mt-0.5 text-xs text-muted-foreground">Also shown with the ? key.</p>
          </div>
          <Button variant="outline" size="sm" onClick={() => useUiStore.getState().setShortcutsOpen(true)}>
            Show
          </Button>
        </div>
      </div>

    </div>
  );
}
