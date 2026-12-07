import { describe, expect, it, vi } from "vitest";
import {
  createSenderImageBatcher,
  parseSenderImages,
  pickSenderImage,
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
