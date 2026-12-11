import { beforeEach, describe, expect, it } from "vitest";
import { TYPING_RESEND_MS, TYPING_STALE_MS, TypingNotifier, typingText, useChatTypingStore } from "../chatTyping";

const anna = { user_id: "@anna:example.org", name: "Anna" };
const bo = { user_id: "@bo:example.org", name: "Bo" };
const cleo = { user_id: "@cleo:example.org", name: "Cleo" };

describe("TypingNotifier", () => {
  function setup() {
    let now = 1_000;
    const sent: boolean[] = [];
    const n = new TypingNotifier((typing) => sent.push(typing), () => now);
    return { n, sent, tick: (ms: number) => (now += ms) };
  }

  it("says typing once, then again only after the resend interval", () => {
    const { n, sent, tick } = setup();
    n.input(true);
    tick(500);
    n.input(true);
    tick(TYPING_RESEND_MS - 600);
    n.input(true);
    expect(sent).toEqual([true]);
    tick(200);
    n.input(true);
    expect(sent).toEqual([true, true]);
  });

  it("stops when the field is emptied, and only once", () => {
    const { n, sent } = setup();
    n.input(true);
    n.input(false);
    n.input(false);
    n.stop();
    expect(sent).toEqual([true, false]);
  });

  it("sends nothing to stop when nothing was started", () => {
    const { n, sent } = setup();
    n.stop();
    n.input(false);
    expect(sent).toEqual([]);
  });

  it("starts again at once after a stop", () => {
    const { n, sent } = setup();
    n.input(true);
    n.stop();
    n.input(true);
    expect(sent).toEqual([true, false, true]);
  });

  it("sends nothing while turned off, but still stops a notice already sent", () => {
    const { n, sent } = setup();
    n.input(true);
    n.enabled = false;
    n.input(true);
    n.stop();
    n.input(true);
    expect(sent).toEqual([true, false]);
  });
});

describe("typing store", () => {
  beforeEach(() => useChatTypingStore.setState({ rooms: {} }));

  it("keeps the list per room and drops an empty one", () => {
    const s = useChatTypingStore.getState();
    s.set("!a", [anna], 0);
    s.set("!b", [bo], 0);
    expect(useChatTypingStore.getState().rooms["!a"].users).toEqual([anna]);
    s.set("!a", [], 1);
    expect(useChatTypingStore.getState().rooms["!a"]).toBeUndefined();
    expect(useChatTypingStore.getState().rooms["!b"].users).toEqual([bo]);
  });

  it("takes someone off when their message comes", () => {
    const s = useChatTypingStore.getState();
    s.set("!a", [anna, bo], 0);
    s.sent("!a", anna.user_id);
    expect(useChatTypingStore.getState().rooms["!a"].users).toEqual([bo]);
    s.sent("!a", bo.user_id);
    expect(useChatTypingStore.getState().rooms["!a"]).toBeUndefined();
    s.sent("!other", bo.user_id);
  });

  it("forgets a list with no news for a long time (a lost stop)", () => {
    const s = useChatTypingStore.getState();
    s.set("!a", [anna], 0);
    s.set("!b", [bo], 20_000);
    s.expire(TYPING_STALE_MS - 1);
    expect(Object.keys(useChatTypingStore.getState().rooms).sort()).toEqual(["!a", "!b"]);
    s.expire(TYPING_STALE_MS);
    expect(Object.keys(useChatTypingStore.getState().rooms)).toEqual(["!b"]);
  });
});

describe("typingText", () => {
  const t = (key: string, v: Record<string, string | number>) => `${key}:${JSON.stringify(v)}`;
  it("names one, two, or one and the count of the others", () => {
    expect(typingText([], t)).toBeNull();
    expect(typingText([anna], t)).toBe('typingOne:{"name":"Anna"}');
    expect(typingText([anna, bo], t)).toBe('typingTwo:{"first":"Anna","second":"Bo"}');
    expect(typingText([anna, bo, cleo], t)).toBe('typingMany:{"name":"Anna","count":2}');
  });
});
