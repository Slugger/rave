"use client";

import { useState } from "react";
import { Code2, FileText } from "lucide-react";
import { useDisplayPreferences } from "@/hooks/useDisplayPreferences";
import { getImageSizePref, setImageSizePref, type ImageSize } from "@/lib/imageResize";
import { useUiStore } from "@/stores/useUiStore";
import { ResetButton, SegmentedControl, SettingsLoading, SettingsPage, SettingsRow, SettingsSection } from "./SettingsUi";
import { useSavePrefs } from "./useSavePrefs";

/** Settings → Composing: writing and sending messages. */
export function ComposingSettings() {
  const { data: prefs, isLoading } = useDisplayPreferences();
  const save = useSavePrefs();
  const setComposeFormat = useUiStore((s) => s.setComposeFormat);
  const [imageSize, setImageSize] = useState<ImageSize | "ask">(() => getImageSizePref());

  const changeFormat = (compose_format: "html" | "text") => {
    setComposeFormat(compose_format);
    save({ compose_format });
  };

  const changeImageSize = (v: ImageSize | "ask") => {
    setImageSizePref(v);
    setImageSize(v);
  };

  const reset = () => {
    setComposeFormat("html");
    changeImageSize("ask");
    save({ compose_format: "html", undo_send_delay: 5 });
  };

  if (isLoading) return <SettingsLoading label="Loading settings..." />;
  if (!prefs) return null;

  return (
    <SettingsPage title="Composing" description="Writing and sending messages. Signatures are set per sender identity (Mail › Identities).">
      <SettingsSection title="Writing">
        <SettingsRow id="setting-compose-format" label="Compose format" description="Default format for new messages">
          <SegmentedControl
            ariaLabel="Compose format"
            value={prefs.compose_format}
            options={[
              { value: "html", label: "HTML", icon: <Code2 className="size-3.5" /> },
              { value: "text", label: "Plain text", icon: <FileText className="size-3.5" /> },
            ]}
            onChange={changeFormat}
          />
        </SettingsRow>
        <SettingsRow id="setting-inserted-images" label="Inserted images" description="Size of large images put in a message (this device)">
          <SegmentedControl<ImageSize | "ask">
            ariaLabel="Inserted images"
            value={imageSize}
            options={[
              { value: "ask", label: "Ask" },
              { value: "small", label: "S" },
              { value: "medium", label: "M" },
              { value: "large", label: "L" },
              { value: "original", label: "Original" },
            ]}
            onChange={changeImageSize}
          />
        </SettingsRow>
      </SettingsSection>

      <SettingsSection title="Sending">
        <SettingsRow id="setting-undo-send" label="Undo send" description="Time to cancel a message after clicking Send">
          <SegmentedControl
            ariaLabel="Undo send"
            value={String(prefs.undo_send_delay ?? 5)}
            options={[
              { value: "0", label: "None" },
              { value: "5", label: "5s" },
              { value: "10", label: "10s" },
              { value: "30", label: "30s" },
            ]}
            onChange={(v) => save({ undo_send_delay: Number(v) })}
          />
        </SettingsRow>
      </SettingsSection>

      <ResetButton onClick={reset} />
    </SettingsPage>
  );
}
