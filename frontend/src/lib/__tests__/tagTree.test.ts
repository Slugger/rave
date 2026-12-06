import { describe, expect, it } from "vitest";
import { buildTagTree, flattenTagTree, parseTagList, planIssues, tagsBelow, tagsForPath } from "../tagTree";

const tag = (id: string, name: string, message_count = 0) => ({ id, name, message_count });

describe("tag tree", () => {
  const tags = [
    tag("1", "Car/Service", 4),
    tag("2", "Car", 1),
    tag("3", "Work", 9),
    tag("4", "Travel/2024/Rome", 2),
    tag("5", "Car/Insurance", 7),
  ];

  it("nests names with a slash, with parents that are not tags themselves", () => {
    const rows = flattenTagTree(buildTagTree(tags)).map((n) => `${"  ".repeat(n.depth)}${n.label}${n.tag ? "" : " (branch)"}`);
    expect(rows).toEqual(["Car", "  Insurance", "  Service", "Travel (branch)", "  2024 (branch)", "    Rome", "Work"]);
  });

  it("sorts each level by messages in the branch", () => {
    const top = buildTagTree(tags, "count").map((n) => n.label);
    // Car: 1 + 4 + 7 = 12, Work 9, Travel 2.
    expect(top).toEqual(["Car", "Work", "Travel"]);
    expect(buildTagTree(tags, "count")[0].children.map((n) => n.label)).toEqual(["Insurance", "Service"]);
  });

  it("leaves out the children of collapsed branches", () => {
    const rows = flattenTagTree(buildTagTree(tags), new Set(["car", "travel/2024"])).map((n) => n.path);
    expect(rows).toEqual(["Car", "Travel", "Travel/2024", "Work"]);
  });

  it("finds the tags below a parent", () => {
    expect(tagsBelow(tags, "car").map((t) => t.name)).toEqual(["Car/Service", "Car/Insurance"]);
    expect(tagsBelow(tags, "Work")).toEqual([]);
  });
});

describe("archive plan", () => {
  it("makes tags by mode", () => {
    const path = ["Car", "Service", "2020"];
    expect(tagsForPath(path, "parent")).toEqual(["Car"]);
    expect(tagsForPath(path, "flat")).toEqual(["Car", "Service", "2020"]);
    expect(tagsForPath(path, "hierarchy")).toEqual(["Car", "Car/Service", "Car/Service/2020"]);
    expect(tagsForPath(["Car"], "hierarchy")).toEqual(["Car"]);
    // A slash inside a folder name is not a level.
    expect(tagsForPath(["A/B"], "flat")).toEqual(["A-B"]);
    expect(tagsForPath(["Old", "old"], "flat")).toEqual(["Old"]);
  });

  it("reads typed tag lists", () => {
    expect(parseTagList(" Car,, Service , car ")).toEqual(["Car", "Service"]);
    expect(parseTagList("  ")).toEqual([]);
  });

  it("finds tags that exist and own tags two folders share", () => {
    const rows = [
      { folder: "Projects", tags: ["Projects"] },
      { folder: "Projects/Car/Service", tags: ["Projects", "Car", "Service"] },
      { folder: "Projects/House/Service", tags: ["Projects", "House", "Service"] },
      { folder: "Projects/House", tags: ["Projects", "House"] },
    ];
    const issues = planIssues(rows, [tag("x", "house", 12)], "Projects");
    expect([...issues.existing]).toEqual([["house", 12]]);
    expect([...issues.shared]).toEqual(["service"]);
    expect(issues.created).toEqual(["Projects", "Car", "Service"]);
    // One tag for everything is what "parent" asks for: no collision.
    const parent = rows.map((r) => ({ folder: r.folder, tags: ["Projects"] }));
    expect(planIssues(parent, [], "Projects").shared.size).toBe(0);
  });
});
