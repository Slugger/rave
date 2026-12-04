/// <reference types="vite/client" />
/**
 * Every language has exactly English's keys, every message is valid ICU
 * MessageFormat, and a translation uses the same {placeholders} as English.
 * Run: npx vitest run src/messages
 */
import { describe, expect, it } from "vitest";
import { parse, TYPE, type MessageFormatElement } from "@formatjs/icu-messageformat-parser";
import { LOCALES } from "@/lib/i18n/languages";

const files = import.meta.glob<{ default: unknown }>("../*.json", { eager: true });
const byLocale = Object.fromEntries(
  Object.entries(files).map(([path, mod]) => [path.replace(/^.*\/(.+)\.json$/, "$1"), mod.default]),
) as Record<string, unknown>;

type Tree = { [key: string]: string | Tree };

function flatten(tree: Tree, prefix = ""): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(tree)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof value === "string") out[path] = value;
    else if (value && typeof value === "object") Object.assign(out, flatten(value, path));
    else throw new Error(`${path}: not a string or object`);
  }
  return out;
}

/** Argument names used in a message (including plural/select arguments and tags). */
function argumentsOf(elements: MessageFormatElement[], into = new Set<string>()): Set<string> {
  for (const el of elements) {
    if (el.type === TYPE.argument || el.type === TYPE.number || el.type === TYPE.date || el.type === TYPE.time) {
      into.add(el.value);
    } else if (el.type === TYPE.plural || el.type === TYPE.select) {
      into.add(el.value);
      for (const option of Object.values(el.options)) argumentsOf(option.value, into);
    } else if (el.type === TYPE.tag) {
      into.add(`<${el.value}>`);
      argumentsOf(el.children, into);
    }
  }
  return into;
}

const en = flatten(byLocale.en as Tree);

describe("messages", () => {
  it("has a file for every language in LOCALES, and no other", () => {
    expect(Object.keys(byLocale).sort()).toEqual([...LOCALES].sort());
  });

  it("keys are camelCase or numeric and namespaces are nested objects", () => {
    for (const key of Object.keys(en)) {
      for (const part of key.split(".")) expect(part, key).toMatch(/^[a-z][a-zA-Z0-9]*$|^[0-9]+$/);
    }
  });

  for (const locale of LOCALES) {
    describe(locale, () => {
      const messages = flatten(byLocale[locale] as Tree);

      it("has exactly the same keys as en.json", () => {
        const missing = Object.keys(en).filter((k) => !(k in messages));
        const extra = Object.keys(messages).filter((k) => !(k in en));
        expect({ missing, extra }).toEqual({ missing: [], extra: [] });
      });

      it("every message is valid ICU and uses English's placeholders", () => {
        const problems: string[] = [];
        for (const [key, message] of Object.entries(messages)) {
          let args: Set<string>;
          try {
            args = argumentsOf(parse(message, { requiresOtherClause: true }));
          } catch (e) {
            problems.push(`${key}: ${(e as Error).message}`);
            continue;
          }
          if (locale === "en" || !(key in en)) continue;
          const want = [...argumentsOf(parse(en[key]))].sort().join(",");
          const got = [...args].sort().join(",");
          if (want !== got) problems.push(`${key}: placeholders {${got}}, English has {${want}}`);
          if (!message.trim()) problems.push(`${key}: empty`);
        }
        expect(problems).toEqual([]);
      });
    });
  }
});
