import { describe, expect, it } from "vitest";
import { stripHtml } from "../utils";

describe("stripHtml", () => {
  it("keeps the editor's lines and blank lines", () => {
    expect(stripHtml("<p>Hej</p><p>Du</p>")).toBe("Hej\nDu");
    expect(stripHtml("<p>Hej</p><p></p><p>Du</p>")).toBe("Hej\n\nDu");
    expect(stripHtml("<p>Hej</p><p><br></p><p>Du</p>")).toBe("Hej\n\nDu");
    expect(stripHtml("<p>one<br>two</p>")).toBe("one\ntwo");
  });

  it("puts list items on lines of their own", () => {
    expect(stripHtml("<p>Plan:</p><ul><li><p>First</p></li><li><p>Second</p></li></ul><p>End</p>")).toBe("Plan:\n- First\n- Second\nEnd");
  });
});
