/** Letter avatars for senders without a photo, as mail apps on phones draw them. */

const HUES = [4, 24, 42, 90, 145, 174, 199, 222, 258, 285, 316, 340];

/** The letter to show: first letter or digit of the name, else of the address. */
export function avatarInitial(name: string, address: string): string {
  for (const source of [name, address]) {
    const m = source.match(/[\p{L}\p{N}]/u);
    if (m) return m[0].toUpperCase();
  }
  return "?";
}

/** A stable colour per sender, so the same sender always gets the same circle. */
export function avatarColor(seed: string): string {
  let h = 0;
  for (const c of seed.toLowerCase()) h = (h * 31 + c.codePointAt(0)!) >>> 0;
  return `hsl(${HUES[h % HUES.length]} 45% 42%)`;
}
