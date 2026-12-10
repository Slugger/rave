"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/** A finished recording: the file, its length (ms) and waveform (0–1, about 100 points). */
export interface VoiceClip {
  file: File;
  duration: number;
  waveform: number[];
}

/** Recording formats in order of preference (Opus first: what the networks take for voice). */
const TYPES: [string, string][] = [
  ["audio/ogg;codecs=opus", "ogg"],
  ["audio/webm;codecs=opus", "webm"],
  ["audio/mp4", "m4a"],
  ["audio/webm", "webm"],
];
/** Level samples per second while recording. */
const SAMPLE_MS = 100;
/** Points the sent waveform has. */
const WAVEFORM_POINTS = 100;
/** Longest recording (the server's file limit is far away; this keeps memory small). */
export const MAX_RECORDING_MS = 15 * 60_000;

export function recordingType(isSupported: (t: string) => boolean): [string, string] | null {
  return TYPES.find(([t]) => isSupported(t)) ?? null;
}

/** Squeeze level samples into `points` values (the peak of each slice), scaled to 0–1. */
export function waveformOf(levels: number[], points = WAVEFORM_POINTS): number[] {
  if (levels.length === 0) return [];
  const n = Math.min(points, levels.length);
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const from = Math.floor((i * levels.length) / n);
    const to = Math.max(from + 1, Math.floor(((i + 1) * levels.length) / n));
    out.push(Math.max(...levels.slice(from, to)));
  }
  const peak = Math.max(...out);
  return peak > 0 ? out.map((v) => Math.min(1, v / peak)) : out;
}

export function voiceRecordingSupported(): boolean {
  return typeof window !== "undefined" && typeof MediaRecorder !== "undefined" && !!navigator.mediaDevices?.getUserMedia;
}

type State = "idle" | "starting" | "recording";

/**
 * Record a voice clip with the microphone (MediaRecorder), with its levels
 * for a waveform. `start` asks for the microphone; `stop` gives the clip;
 * `cancel` throws it away. The microphone is released either way.
 */
export function useVoiceRecorder() {
  const [state, setState] = useState<State>("idle");
  const [elapsed, setElapsed] = useState(0);
  const [levels, setLevels] = useState<number[]>([]);
  const rec = useRef<{
    recorder: MediaRecorder;
    stream: MediaStream;
    chunks: Blob[];
    ctx: AudioContext | null;
    timer: ReturnType<typeof setInterval>;
    started: number;
    levels: number[];
    type: [string, string];
  } | null>(null);

  const release = useCallback(() => {
    const r = rec.current;
    rec.current = null;
    if (!r) return;
    clearInterval(r.timer);
    r.stream.getTracks().forEach((t) => t.stop());
    void r.ctx?.close().catch(() => {});
    setState("idle");
    setElapsed(0);
    setLevels([]);
  }, []);

  useEffect(() => release, [release]);

  const start = useCallback(async () => {
    if (rec.current || !voiceRecordingSupported()) return;
    setState("starting");
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (e) {
      setState("idle");
      throw e;
    }
    const type = recordingType((t) => MediaRecorder.isTypeSupported(t)) ?? ["", "webm"];
    const recorder = type[0] ? new MediaRecorder(stream, { mimeType: type[0] }) : new MediaRecorder(stream);
    const chunks: Blob[] = [];
    recorder.ondataavailable = (e) => {
      if (e.data.size > 0) chunks.push(e.data);
    };
    let ctx: AudioContext | null = null;
    let analyser: AnalyserNode | null = null;
    try {
      ctx = new AudioContext();
      analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      ctx.createMediaStreamSource(stream).connect(analyser);
    } catch {
      ctx = null;
      analyser = null;
    }
    const buf = analyser ? new Uint8Array(analyser.fftSize) : null;
    const started = Date.now();
    const all: number[] = [];
    const timer = setInterval(() => {
      const now = Date.now() - started;
      setElapsed(now);
      if (analyser && buf) {
        analyser.getByteTimeDomainData(buf);
        let sum = 0;
        for (const v of buf) sum += ((v - 128) / 128) ** 2;
        all.push(Math.sqrt(sum / buf.length));
        setLevels(all.slice(-48));
      }
      if (now >= MAX_RECORDING_MS && recorder.state === "recording") recorder.stop();
    }, SAMPLE_MS);
    rec.current = { recorder, stream, chunks, ctx, timer, started, levels: all, type: type as [string, string] };
    recorder.start(1000);
    setState("recording");
  }, []);

  const stop = useCallback(async (): Promise<VoiceClip | null> => {
    const r = rec.current;
    if (!r) return null;
    const done = new Promise<void>((resolve) => {
      if (r.recorder.state === "inactive") resolve();
      else r.recorder.addEventListener("stop", () => resolve(), { once: true });
    });
    if (r.recorder.state !== "inactive") r.recorder.stop();
    await done;
    const duration = Date.now() - r.started;
    const mime = (r.recorder.mimeType || r.type[0] || "audio/webm").split(";")[0];
    const blob = new Blob(r.chunks, { type: mime });
    const stamp = new Date().toISOString().slice(0, 19).replace(/[T:]/g, "-");
    const file = new File([blob], `voice-${stamp}.${r.type[1]}`, { type: mime });
    const waveform = waveformOf(r.levels);
    release();
    return blob.size > 0 ? { file, duration, waveform } : null;
  }, [release]);

  return { state, elapsed, levels, start, stop, cancel: release };
}
