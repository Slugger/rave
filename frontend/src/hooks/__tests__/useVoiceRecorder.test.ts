import { describe, expect, it } from "vitest";
import { recordingType, waveformOf } from "../useVoiceRecorder";

describe("voice recording", () => {
  it("records Opus when the browser can", () => {
    expect(recordingType(() => true)).toEqual(["audio/ogg;codecs=opus", "ogg"]);
    expect(recordingType((t) => t.startsWith("audio/webm"))).toEqual(["audio/webm;codecs=opus", "webm"]);
    expect(recordingType((t) => t === "audio/mp4")).toEqual(["audio/mp4", "m4a"]);
    expect(recordingType(() => false)).toBeNull();
  });

  it("squeezes the levels into a waveform of peaks scaled to 0–1", () => {
    expect(waveformOf([])).toEqual([]);
    expect(waveformOf([0.1, 0.2], 100)).toEqual([0.5, 1]);
    const w = waveformOf(Array.from({ length: 1000 }, (_, i) => (i % 10) / 20), 100);
    expect(w).toHaveLength(100);
    expect(Math.max(...w)).toBe(1);
    expect(w.every((v) => v >= 0 && v <= 1)).toBe(true);
  });
});
