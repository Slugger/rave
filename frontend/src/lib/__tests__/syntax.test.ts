import { describe, expect, it } from "vitest";
import { colourCodeIn, highlightTokens, knownLanguage, languageOfFile, loadHighlighter, tokenLines } from "../syntax";

describe("syntax colours", () => {
  it("colours a known language or alias, never plain text, logs or Mermaid", async () => {
    const hl = await loadHighlighter();
    expect(knownLanguage(hl, "rs")).toBe("rs");
    expect(knownLanguage(hl, "Python")).toBe("python");
    expect(knownLanguage(hl, "txt")).toBeNull();
    expect(knownLanguage(hl, "log")).toBeNull();
    expect(knownLanguage(hl, "mermaid")).toBeNull();
    expect(knownLanguage(hl, "no-such-language")).toBeNull();
    const tokens = highlightTokens(hl, "rust", 'fn main() {\n    let s = "hi";\n}')!;
    expect(tokens.map((t) => t.text).join("")).toBe('fn main() {\n    let s = "hi";\n}');
    expect(tokens.find((t) => t.text === "fn")?.cls).toBe("hl-keyword");
    expect(tokens.find((t) => t.text === '"hi"')?.cls).toBe("hl-string");
    expect(highlightTokens(hl, "text", "fn main()")).toBeNull();
  });

  it("splits runs into lines", () => {
    expect(tokenLines([{ text: "a\nb", cls: "x" }, { text: "c", cls: "" }, { text: "\n", cls: "" }])).toEqual([
      [{ text: "a", cls: "x" }],
      [{ text: "b", cls: "x" }, { text: "c", cls: "" }],
      [],
    ]);
  });

  it("colours code blocks in HTML in place, keeping their text, once", async () => {
    const hl = await loadHighlighter();
    const root = document.createElement("div");
    root.innerHTML = '<pre><code class="language-python">def f(): return 1</code></pre><pre><code>def g(): pass</code></pre>';
    colourCodeIn(root, hl);
    const [py, plain] = Array.from(root.querySelectorAll("code"));
    expect(py.textContent).toBe("def f(): return 1");
    expect(py.querySelector(".hl-keyword")?.textContent).toBe("def");
    expect(plain.querySelector("span")).toBeNull();
    const html = root.innerHTML;
    colourCodeIn(root, hl);
    expect(root.innerHTML).toBe(html);
  });

  it("takes a file's extension as its language", () => {
    expect(languageOfFile("src/main.rs")).toBe("rs");
    expect(languageOfFile("Dockerfile")).toBe("dockerfile");
    expect(languageOfFile("")).toBeNull();
  });
});

describe("guessing a language", () => {
  it("guesses code it is fairly sure of, and leaves prose plain", async () => {
    const { guessLanguage } = await import("../syntax");
    const hl = await loadHighlighter();
    expect(guessLanguage(hl, "def area(w, h):\n    return w * h\n\nif __name__ == '__main__':\n    print(area(2, 3))\n")).toBe("python");
    expect(guessLanguage(hl, "Hi all, the meeting moves to Thursday at ten. Bring the plans and the budget for next year.")).toBeNull();
    expect(guessLanguage(hl, "short")).toBeNull();
    // Long prose scores in some language, but has no code punctuation.
    const prose = "We moved the meeting to Thursday at ten, and the plans are in the shared folder. ".repeat(40);
    expect(guessLanguage(hl, prose)).toBeNull();
  });
});
