/**
 * A small in-memory Cache Storage (caches.open/keys/match/put/delete), enough
 * for the share target's code and the service worker. Entries are keyed by URL;
 * a stored value is returned as is (`clone()` when it has one).
 */
type Stored = object;

export class FakeCache {
  entries = new Map<string, Stored>();
  private url(req: RequestInfo | URL): string {
    return typeof req === "string" ? req : req instanceof URL ? req.href : req.url;
  }
  async match(req: RequestInfo | URL) {
    const hit = this.entries.get(this.url(req));
    const clone = (hit as { clone?: () => unknown } | undefined)?.clone;
    return hit && clone ? clone.call(hit) : hit;
  }
  async put(req: RequestInfo | URL, res: Stored) {
    this.entries.set(this.url(req), res);
  }
  async delete(req: RequestInfo | URL) {
    return this.entries.delete(this.url(req));
  }
  async keys() {
    return [...this.entries.keys()].map((url) => ({ url }));
  }
}

export class FakeCacheStorage {
  stores = new Map<string, FakeCache>();
  async open(name: string) {
    if (!this.stores.has(name)) this.stores.set(name, new FakeCache());
    return this.stores.get(name)!;
  }
  async keys() {
    return [...this.stores.keys()];
  }
  async delete(name: string) {
    return this.stores.delete(name);
  }
}
