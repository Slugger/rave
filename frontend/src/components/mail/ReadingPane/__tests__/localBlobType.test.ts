import { describe, expect, it } from "vitest";
import { localBlobType } from "../LocalFiles";

describe("localBlobType", () => {
  it("keeps the types a browser shows passively", () => {
    expect(localBlobType("image/png")).toBe("image/png");
    expect(localBlobType("application/pdf")).toBe("application/pdf");
    expect(localBlobType("text/plain; charset=utf-8")).toBe("text/plain; charset=utf-8");
    expect(localBlobType("audio/ogg")).toBe("audio/ogg");
    expect(localBlobType("Video/MP4")).toBe("video/mp4");
  });

  it("makes everything else a download", () => {
    for (const t of ["text/html", "application/xhtml+xml", "image/svg+xml", "text/xml", "application/javascript", "message/rfc822", "application/x-unknown", ""]) {
      expect(localBlobType(t)).toBe("application/octet-stream");
    }
  });
});
