import { afterEach, describe, expect, it, vi } from "vitest";
import { copyText } from "../clipboard";

function stubClipboard(clipboard: unknown) {
  Object.defineProperty(navigator, "clipboard", { value: clipboard, configurable: true });
}

describe("copyText", () => {
  afterEach(() => {
    stubClipboard(undefined);
    vi.restoreAllMocks();
    Reflect.deleteProperty(document, "execCommand");
  });

  function stubExecCommand(result: boolean | Error) {
    const seen: string[] = [];
    const exec = vi.fn((cmd: string) => {
      const area = document.activeElement as HTMLTextAreaElement;
      seen.push(`${cmd}:${area.value.slice(area.selectionStart, area.selectionEnd)}`);
      if (result instanceof Error) throw result;
      return result;
    });
    Object.defineProperty(document, "execCommand", { value: exec, configurable: true });
    return { exec, seen };
  }

  it("uses the Clipboard API when there is one", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    stubClipboard({ writeText });
    const { exec } = stubExecCommand(true);
    expect(await copyText("alice@example.com")).toBe(true);
    expect(writeText).toHaveBeenCalledWith("alice@example.com");
    expect(exec).not.toHaveBeenCalled();
  });

  it("copies from a hidden textarea over plain http, where navigator.clipboard is missing", async () => {
    stubClipboard(undefined);
    const { seen } = stubExecCommand(true);
    expect(await copyText("Bob <bob@example.com>")).toBe(true);
    expect(seen).toEqual(["copy:Bob <bob@example.com>"]);
    expect(document.querySelector("textarea")).toBeNull();
  });

  it("falls back when the Clipboard API refuses", async () => {
    stubClipboard({ writeText: vi.fn().mockRejectedValue(new Error("NotAllowedError")) });
    const { exec } = stubExecCommand(true);
    expect(await copyText("secret")).toBe(true);
    expect(exec).toHaveBeenCalledWith("copy");
  });

  it("reports failure when neither way works", async () => {
    stubClipboard(undefined);
    stubExecCommand(false);
    expect(await copyText("secret")).toBe(false);
    stubExecCommand(new Error("unsupported"));
    expect(await copyText("secret")).toBe(false);
    expect(document.querySelector("textarea")).toBeNull();
  });

  it("gives focus back to what had it", async () => {
    stubClipboard(undefined);
    stubExecCommand(true);
    const button = document.createElement("button");
    document.body.appendChild(button);
    button.focus();
    await copyText("x");
    expect(document.activeElement).toBe(button);
    button.remove();
  });
});
