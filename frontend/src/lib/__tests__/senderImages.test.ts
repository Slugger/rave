import { describe, expect, it, vi } from "vitest";
import {
  createSenderImageBatcher,
  createSenderImageStore,
  LATER,
  parseSenderImages,
  pickSenderImage,
  senderImageAnswers,
  type SenderImageAnswer,
  senderImageKey,
  senderImagesSetting,
  showListAvatars,
  usesServerSources,
} from "../senderImages";

describe("sender image sources", () => {
  it("default to contact photos and BIMI; Gravatar and site icons only when chosen", () => {
    expect(parseSenderImages(undefined)).toEqual(["contacts", "bimi"]);
    expect(parseSenderImages(null)).toEqual(["contacts", "bimi"]);
    expect(parseSenderImages("")).toEqual([]);
    expect(parseSenderImages("favicon, gravatar,bogus")).toEqual(["gravatar", "favicon"]);
    expect(senderImagesSetting(["favicon", "contacts", "favicon"])).toBe("contacts,favicon");
    expect(usesServerSources(["contacts"])).toBe(false);
    expect(usesServerSources(["contacts", "gravatar"])).toBe(true);
  });

  it("first hit wins: the contact photo, then the server's image, else the letter circle", () => {
    const all = parseSenderImages("contacts,bimi,gravatar,favicon");
    expect(pickSenderImage(all, { contact: "/c.jpg", server: "/s.svg" })).toBe("/c.jpg");
    expect(pickSenderImage(all, { server: "/s.svg" })).toBe("/s.svg");
    expect(pickSenderImage(all, { server: null })).toBeUndefined();
    // A source switched off is not used even when something was found.
    expect(pickSenderImage(["bimi"], { contact: "/c.jpg", server: "/s.svg" })).toBe("/s.svg");
    expect(pickSenderImage(["contacts"], { server: "/s.svg" })).toBeUndefined();
    expect(pickSenderImage([], { contact: "/c.jpg", server: "/s.svg" })).toBeUndefined();
  });

  it("circles in the list: on phones by default, off in wider layouts by default", () => {
    expect(showListAvatars(undefined, true)).toBe(true);
    expect(showListAvatars(undefined, false)).toBe(false);
    expect(showListAvatars({}, true)).toBe(true);
    expect(showListAvatars({ list_avatars_phone: false }, true)).toBe(false);
    expect(showListAvatars({ list_avatars_wide: true }, false)).toBe(true);
    expect(showListAvatars({ list_avatars_wide: true, list_avatars_phone: false }, true)).toBe(false);
  });

  it("looks up plain addresses only, in lower case", () => {
    expect(senderImageKey(" Anna@Example.COM ")).toBe("anna@example.com");
    expect(senderImageKey("")).toBe("");
    expect(senderImageKey("undisclosed-recipients")).toBe("");
    expect(senderImageKey("a,b@example.com")).toBe("");
    expect(senderImageKey(undefined)).toBe("");
  });
});

describe("the lookup batcher", () => {
  it("asks for the addresses of one moment in one request, each once", async () => {
    vi.useFakeTimers();
    try {
      const fetcher = vi.fn(async (emails: string[]) => Object.fromEntries(emails.map((e) => [e, e === "a@x.se" ? "/img/a" : null])));
      const b = createSenderImageBatcher(fetcher, { delayMs: 10 });
      const results = Promise.all([b.load("a@x.se"), b.load("b@x.se"), b.load("a@x.se")]);
      await vi.advanceTimersByTimeAsync(10);
      expect(await results).toEqual(["/img/a", null, "/img/a"]);
      expect(fetcher).toHaveBeenCalledTimes(1);
      expect(fetcher).toHaveBeenCalledWith(["a@x.se", "b@x.se"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("splits large batches, keeps few requests running, and a failure is the letter circle", async () => {
    vi.useFakeTimers();
    try {
      let running = 0;
      let most = 0;
      const fetcher = vi.fn(async (emails: string[]) => {
        running++;
        most = Math.max(most, running);
        await new Promise((r) => setTimeout(r, 5));
        running--;
        if (emails.includes("fail@x.se")) throw new Error("down");
        return Object.fromEntries(emails.map((e) => [e, `/img/${e}`]));
      });
      const b = createSenderImageBatcher(fetcher, { delayMs: 1, maxBatch: 2, maxConcurrent: 2 });
      const emails = ["a@x.se", "b@x.se", "c@x.se", "d@x.se", "fail@x.se", "e@x.se"];
      const all = Promise.all(emails.map((e) => b.load(e)));
      await vi.advanceTimersByTimeAsync(50);
      const got = await all;
      expect(fetcher).toHaveBeenCalledTimes(3);
      expect(most).toBe(2);
      expect(got.slice(0, 4)).toEqual(["/img/a@x.se", "/img/b@x.se", "/img/c@x.se", "/img/d@x.se"]);
      expect(got.slice(4)).toEqual([null, null]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("the lookup batcher drops addresses no longer shown", () => {
  it("takes a waiting address out of the next request", async () => {
    vi.useFakeTimers();
    try {
      const fetcher = vi.fn(async (emails: string[]) => Object.fromEntries(emails.map((e) => [e, `/img/${e}`])));
      const b = createSenderImageBatcher(fetcher, { delayMs: 10 });
      const a = b.load("a@x.se");
      const gone = b.load("b@x.se");
      b.drop("b@x.se");
      await vi.advanceTimersByTimeAsync(10);
      expect(await a).toBe("/img/a@x.se");
      expect(await gone).toBeUndefined();
      expect(fetcher).toHaveBeenCalledWith(["a@x.se"]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("the shared sender image store", () => {
  const on = { sources: ["contacts", "bimi"] as const, askServer: true, account: "acc" };

  function setup() {
    const pending = new Map<string, (v: SenderImageAnswer | undefined) => void>();
    const batcher = {
      load: vi.fn((email: string) => new Promise<SenderImageAnswer | undefined>((r) => pending.set(email, r))),
      drop: vi.fn((email: string) => {
        pending.get(email)?.(undefined);
        pending.delete(email);
      }),
    };
    let t = 0;
    const store = createSenderImageStore(batcher, { ttlMs: 1000, retryMs: 100, now: () => t });
    store.setConfig({ ...on, sources: [...on.sources] });
    return { store, batcher, pending, tick: (ms: number) => (t += ms) };
  }
  const flush = () => new Promise((r) => setTimeout(r, 0));

  it("looks an address up once for all its rows and tells only them", async () => {
    const { store, batcher, pending } = setup();
    const key = store.keyFor(store.getConfig(), "a@x.se");
    const other = store.keyFor(store.getConfig(), "b@x.se");
    const rowA1 = vi.fn();
    const rowA2 = vi.fn();
    const rowB = vi.fn();
    store.subscribe(key, "a@x.se", rowA1);
    store.subscribe(key, "a@x.se", rowA2);
    store.subscribe(other, "b@x.se", rowB);
    expect(batcher.load).toHaveBeenCalledTimes(2);
    expect(store.read(key)).toBeUndefined();
    pending.get("a@x.se")?.("/img/a");
    await flush();
    expect(store.read(key)).toBe("/img/a");
    expect(rowA1).toHaveBeenCalledTimes(1);
    expect(rowA2).toHaveBeenCalledTimes(1);
    expect(rowB).not.toHaveBeenCalled();
  });

  it("keeps a result for its lifetime, then asks again when shown", async () => {
    const { store, batcher, pending, tick } = setup();
    const key = store.keyFor(store.getConfig(), "a@x.se");
    const off = store.subscribe(key, "a@x.se", vi.fn());
    pending.get("a@x.se")?.(null);
    await flush();
    off();
    store.subscribe(key, "a@x.se", vi.fn())();
    expect(batcher.load).toHaveBeenCalledTimes(1);
    tick(2000);
    store.subscribe(key, "a@x.se", vi.fn());
    expect(batcher.load).toHaveBeenCalledTimes(2);
    // The old answer stays while it is asked again.
    expect(store.read(key)).toBeNull();
  });

  it("an address the server put off shows the letter and is asked again soon", async () => {
    const { store, batcher, pending, tick } = setup();
    const key = store.keyFor(store.getConfig(), "a@x.se");
    const off = store.subscribe(key, "a@x.se", vi.fn());
    pending.get("a@x.se")?.(LATER);
    await flush();
    off();
    expect(store.read(key)).toBeNull();
    store.subscribe(key, "a@x.se", vi.fn())();
    expect(batcher.load).toHaveBeenCalledTimes(1);
    tick(150);
    store.subscribe(key, "a@x.se", vi.fn());
    expect(batcher.load).toHaveBeenCalledTimes(2);
  });

  it("reads the server's later list", () => {
    expect(senderImageAnswers({ avatars: { "a@x.se": "/img/a", "b@x.se": null }, later: ["b@x.se"] })).toEqual({
      "a@x.se": "/img/a",
      "b@x.se": LATER,
    });
    expect(senderImageAnswers({ avatars: { "a@x.se": null } })).toEqual({ "a@x.se": null });
  });

  it("a row gone before its request went out is dropped from it", () => {
    const { store, batcher } = setup();
    const key = store.keyFor(store.getConfig(), "a@x.se");
    store.subscribe(key, "a@x.se", vi.fn())();
    expect(batcher.drop).toHaveBeenCalledWith("a@x.se");
  });

  it("while paused only notes the rows, and looks up those still shown when resumed", () => {
    const { store, batcher } = setup();
    store.setPaused(true);
    const shown = store.keyFor(store.getConfig(), "a@x.se");
    const passed = store.keyFor(store.getConfig(), "b@x.se");
    store.subscribe(shown, "a@x.se", vi.fn());
    store.subscribe(passed, "b@x.se", vi.fn())();
    expect(batcher.load).not.toHaveBeenCalled();
    store.setPaused(false);
    expect(batcher.load).toHaveBeenCalledTimes(1);
    expect(batcher.load).toHaveBeenCalledWith("a@x.se");
  });

  it("keys by account and sources, and asks nothing without the server's part", () => {
    const { store } = setup();
    const c = store.getConfig();
    expect(store.keyFor(c, "a@x.se")).not.toBe(store.keyFor({ ...c, account: "other" }, "a@x.se"));
    expect(store.keyFor(c, "a@x.se")).not.toBe(store.keyFor({ ...c, sources: ["contacts", "gravatar"] }, "a@x.se"));
    expect(store.keyFor({ ...c, askServer: false }, "a@x.se")).toBe("");
    expect(store.keyFor(c, "")).toBe("");
  });

  it("tells the circles when the settings change, not when they stay the same", () => {
    const { store } = setup();
    const listener = vi.fn();
    store.subscribeConfig(listener);
    store.setConfig({ ...on, sources: ["bimi", "contacts"] });
    expect(listener).not.toHaveBeenCalled();
    store.setConfig({ ...on, sources: [...on.sources], askServer: false });
    expect(listener).toHaveBeenCalledTimes(1);
  });
});
