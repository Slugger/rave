import { describe, expect, it } from "vitest";
import { isOtherBuild } from "../useAppUpdate";

const page = (id: string) => `<script src="/_next/static/chunks/a.js"></script><script>self.__next_f.push([1,"{\\"b\\":\\"${id}\\"}"])</script>`;

describe("isOtherBuild", () => {
  it("is false for the page of the running build, whatever chunks the tab loaded since", () => {
    expect(isOtherBuild(page("rave-abc"), "rave-abc")).toBe(false);
  });
  it("is true for a page from a newer build", () => {
    expect(isOtherBuild(page("rave-def"), "rave-abc")).toBe(true);
  });
  it("ignores pages that are not the app (an error page from a proxy)", () => {
    expect(isOtherBuild("<html>502 Bad Gateway</html>", "rave-abc")).toBe(false);
  });
});
