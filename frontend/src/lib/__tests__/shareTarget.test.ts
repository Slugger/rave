import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeCacheStorage } from "@/test/fakeCaches";
import {
  SHARE_CACHE,
  discardShare,
  loadSharedContent,
  pendingShare,
  savePendingShare,
  shareBody,
  shareFromSearch,
  stashShareFromLocation,
} from "../shareTarget";

const ID = "0f8fad5b-d9cb-469f-a165-70867728950e";
const prefix = (id = ID) => `${window.location.origin}/__share/${id}/`;

let storage: FakeCacheStorage;

/** What the service worker leaves for a share: meta plus one entry per file. */
async function storeShare(id: string, meta: object, files: Blob[] = []) {
  const cache = await storage.open(SHARE_CACHE);
  await cache.put(prefix(id) + "meta", { json: async () => meta });
  files.forEach((b, i) => cache.put(`${prefix(id)}file/${i}`, { blob: async () => b }));
}

beforeEach(() => {
  storage = new FakeCacheStorage();
  vi.stubGlobal("caches", storage);
  sessionStorage.clear();
  window.history.replaceState(null, "", "/mail");
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("shareFromSearch", () => {
  it("reads a stored share by id", () => {
    expect(shareFromSearch(`?share=${ID}`)).toEqual({ kind: "stored", id: ID });
  });

  it("reads an inline share's title, text and link", () => {
    expect(shareFromSearch("?share=inline&title=Hej+d%C3%A5&text=a%26b&url=https%3A%2F%2Fexample.com%2F%3Fx%3D1")).toEqual({
      kind: "inline",
      title: "Hej då",
      text: "a&b",
      url: "https://example.com/?x=1",
    });
    expect(shareFromSearch("?share=inline")).toEqual({ kind: "inline", title: "", text: "", url: "" });
  });

  it("knows a failed share and ignores anything else", () => {
    expect(shareFromSearch("?share=failed")).toEqual({ kind: "failed" });
    expect(shareFromSearch("?share=../../etc")).toBeNull();
    expect(shareFromSearch("?mailto=x")).toBeNull();
    expect(shareFromSearch("")).toBeNull();
  });
});

describe("shareBody", () => {
  it("puts the link after the text", () => {
    expect(shareBody({ text: "Look at this", url: "https://example.com/a" })).toBe("Look at this\n\nhttps://example.com/a");
  });
  it("does not repeat a link the text already has", () => {
    expect(shareBody({ text: "Look https://example.com/a", url: "https://example.com/a" })).toBe("Look https://example.com/a");
  });
  it("is just the link, or just the text", () => {
    expect(shareBody({ text: "", url: "https://example.com/a" })).toBe("https://example.com/a");
    expect(shareBody({ text: " hi ", url: "" })).toBe("hi");
  });
});

describe("keeping a share through the login", () => {
  it("moves it from the address into session storage", () => {
    window.history.replaceState(null, "", `/mail?share=${ID}#inbox`);
    expect(stashShareFromLocation()).toBe(true);
    expect(window.location.search).toBe("");
    expect(window.location.hash).toBe("#inbox");
    expect(pendingShare()).toEqual({ kind: "stored", id: ID });
    expect(stashShareFromLocation()).toBe(false);
    expect(pendingShare()).toEqual({ kind: "stored", id: ID });
  });

  it("drops an old share and its files", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    await storeShare(ID, { title: "t", files: [{ name: "a.txt", type: "text/plain" }] }, [new Blob(["a"])]);
    savePendingShare({ kind: "stored", id: ID });
    vi.setSystemTime(Date.now() + 31 * 60_000);
    expect(pendingShare()).toBeNull();
    await vi.waitFor(async () => expect((await storage.open(SHARE_CACHE)).entries.size).toBe(0));
  });

  it("a newer share replaces one still waiting, and its files go", async () => {
    const other = "1e8fad5b-d9cb-469f-a165-70867728950e";
    await storeShare(ID, { title: "old" });
    await storeShare(other, { title: "new" });
    savePendingShare({ kind: "stored", id: ID });
    savePendingShare({ kind: "stored", id: other });
    expect(pendingShare()).toEqual({ kind: "stored", id: other });
    await vi.waitFor(async () => {
      const urls = [...(await storage.open(SHARE_CACHE)).entries.keys()];
      expect(urls).toEqual([prefix(other) + "meta"]);
    });
  });
});

describe("loading and discarding a stored share", () => {
  it("gives the text and the files back as File objects", async () => {
    await storeShare(
      ID,
      {
        title: "Holiday",
        text: "Pictures",
        url: "",
        files: [
          { name: "a.jpg", type: "image/jpeg", size: 3 },
          { name: "b.pdf", type: "application/pdf", size: 2 },
        ],
        rejected: [{ name: "c.exe", reason: "type" }],
      },
      [new Blob(["abc"]), new Blob(["pd"])],
    );
    const content = await loadSharedContent({ kind: "stored", id: ID });
    expect(content?.title).toBe("Holiday");
    expect(content?.files.map((f) => [f.name, f.type, f.size])).toEqual([
      ["a.jpg", "image/jpeg", 3],
      ["b.pdf", "application/pdf", 2],
    ]);
    expect(content?.rejected).toEqual([{ name: "c.exe", reason: "type" }]);
  });

  it("is null when nothing is stored, or the worker failed", async () => {
    expect(await loadSharedContent({ kind: "stored", id: ID })).toBeNull();
    expect(await loadSharedContent({ kind: "failed" })).toBeNull();
  });

  it("an inline share needs no storage", async () => {
    expect(await loadSharedContent({ kind: "inline", title: "T", text: "x", url: "" })).toEqual({
      title: "T",
      text: "x",
      url: "",
      files: [],
      rejected: [],
    });
  });

  it("discarding deletes only that share's entries", async () => {
    const other = "1e8fad5b-d9cb-469f-a165-70867728950e";
    await storeShare(ID, { files: [{ name: "a", type: "text/plain" }] }, [new Blob(["a"])]);
    await storeShare(other, {});
    await discardShare(ID);
    expect([...(await storage.open(SHARE_CACHE)).entries.keys()]).toEqual([prefix(other) + "meta"]);
  });
});
