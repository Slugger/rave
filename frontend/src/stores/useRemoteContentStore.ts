import { create } from "zustand";

/**
 * Messages whose remote content (images, stylesheets on other hosts) the user
 * allowed in this session, by `folder:uid`. Shared by the reader (which shows
 * them) and printing (which then prints them too); not kept across reloads.
 */
interface RemoteContentState {
  allowed: ReadonlySet<string>;
  allow: (key: string) => void;
}

export const remoteContentKey = (folder: string, uid: number): string => `${folder}:${uid}`;

export const useRemoteContentStore = create<RemoteContentState>((set) => ({
  allowed: new Set<string>(),
  allow: (key) =>
    set((s) => (s.allowed.has(key) ? s : { allowed: new Set(s.allowed).add(key) })),
}));
