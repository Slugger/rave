import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ArchivePlan } from "../ArchiveAsTagsDialog";
import type { ArchivePreview } from "@/hooks/useTagJobs";

const { start } = vi.hoisted(() => ({ start: vi.fn() }));

vi.mock("@/hooks/useTags", () => ({
  useTags: () => ({
    data: {
      tags: [{ id: "x", name: "Service", color: "#000", keyword: "service", message_count: 14, show_in_sidebar: true, created_at: "", updated_at: "" }],
    },
  }),
}));

vi.mock("@/hooks/useTagJobs", () => ({
  useStartArchive: () => ({ mutate: start, isPending: false }),
}));

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const folder = (name: string, path: string[], messages: number) => ({ id: `id-${name}`, name, path, messages });

const preview = (over: Partial<ArchivePreview> = {}): ArchivePreview => ({
  folder: "Projects",
  delimiter: "/",
  folders: [
    folder("Projects", ["Projects"], 3),
    folder("Projects/Car", ["Projects", "Car"], 10),
    folder("Projects/Car/Service", ["Projects", "Car", "Service"], 20),
    folder("Projects/House", ["Projects", "House"], 5),
    folder("Projects/House/Service", ["Projects", "House", "Service"], 7),
  ],
  skipped: [],
  archive: "Archive",
  refused: false,
  filters: [],
  filters_unavailable: false,
  fetch_accounts: [],
  ...over,
});

const fields = () => screen.getAllByRole("textbox").map((i) => (i as HTMLInputElement).value);
const chips = () => screen.getAllByTestId("plan-tag").map((c) => `${c.textContent}|${c.dataset.issue}`);

describe("archive a folder as tags", () => {
  beforeEach(() => start.mockReset());

  it("starts with a tag per level and switches mode", () => {
    render(<ArchivePlan preview={preview()} onDone={vi.fn()} />);
    expect(fields()).toEqual(["Projects", "Projects, Car", "Projects, Car, Service", "Projects, House", "Projects, House, Service"]);
    expect(screen.getByTestId("mode-example").textContent).toBe("Projects/Car → Projects + Car");

    fireEvent.click(screen.getByRole("button", { name: "Tag tree" }));
    expect(fields()[2]).toBe("Projects, Projects/Car, Projects/Car/Service");
    fireEvent.click(screen.getByRole("button", { name: "One tag" }));
    expect(new Set(fields())).toEqual(new Set(["Projects"]));
  });

  it("marks tags that exist and own tags two folders share", () => {
    render(<ArchivePlan preview={preview()} onDone={vi.fn()} />);
    const c = chips();
    expect(c).toContain("Service · also another folder's|shared");
    expect(c).toContain("Car|new");
    // In the tag tree the two Service folders differ again; Service itself no longer is a tag.
    fireEvent.click(screen.getByRole("button", { name: "Tag tree" }));
    expect(chips().some((x) => x.endsWith("|shared"))).toBe(false);
    // An existing tag shows its messages.
    fireEvent.change(screen.getAllByRole("textbox")[1], { target: { value: "Service" } });
    expect(chips()).toContain("Service · exists, 14 messages|exists");
  });

  it("hides the new tags by default when there are many, and sends the edited plan", () => {
    const many = preview({
      folders: Array.from({ length: 7 }, (_, i) => folder(i ? `Old/F${i}` : "Old", i ? ["Old", `F${i}`] : ["Old"], 1)),
    });
    render(<ArchivePlan preview={many} onDone={vi.fn()} />);
    expect(screen.getByRole("checkbox", { name: "Hide the 7 new tags in the sidebar" }).getAttribute("aria-checked")).toBe("true");
    fireEvent.change(screen.getAllByRole("textbox")[1], { target: { value: "Old, First" } });
    fireEvent.click(screen.getByRole("button", { name: "Archive as tags" }));
    const req = start.mock.calls[0][0];
    expect(req.folderId).toBe("id-Old");
    expect(req.entries[1]).toEqual({ folderId: "id-Old/F1", tags: ["Old", "First"] });
    expect(req.hideNewTags).toBe(true);
    expect(req.createArchive).toBe(false);
  });

  it("keeps few new tags visible and refuses an empty row", () => {
    render(<ArchivePlan preview={preview()} onDone={vi.fn()} />);
    expect(screen.getByRole("checkbox", { name: /Hide the 3 new tags/ }).getAttribute("aria-checked")).toBe("false");
    fireEvent.change(screen.getAllByRole("textbox")[0], { target: { value: " , " } });
    expect(screen.getByText("Every folder needs at least one tag")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Archive as tags" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("warns about filters and other accounts, and asks to create the archive", () => {
    render(
      <ArchivePlan
        preview={preview({
          archive: null,
          filters: [
            { id: "s1", name: "Garage mail", folders: ["Projects/Car"], rewritable: true },
            { id: "s2", name: "Raw rule", folders: ["Projects"], rewritable: false },
          ],
          fetch_accounts: [{ id: 3, name: "Old account", folder: "Projects/House" }],
        })}
        onDone={vi.fn()}
      />,
    );
    const filters = screen.getByTestId("filters-warning").textContent ?? "";
    expect(filters).toContain("2 filters file mail into these folders");
    expect(filters).toContain("“Garage mail” → Projects/Car");
    expect(filters).toContain("Sieve text, change it by hand");
    expect(screen.getByTestId("fetch-warning").textContent).toContain("Old account → Projects/House");
    const go = screen.getByRole("button", { name: "Archive as tags" }) as HTMLButtonElement;
    expect(go.disabled).toBe(true);
    fireEvent.click(screen.getByRole("checkbox", { name: "Create a folder “Archive”" }));
    fireEvent.click(screen.getByRole("button", { name: "Leave them" }));
    fireEvent.click(go);
    expect(start.mock.calls[0][0]).toMatchObject({ createArchive: true, rewriteFilters: false });
  });

  it("explains a standard folder cannot be archived", () => {
    render(<ArchivePlan preview={preview({ refused: true })} onDone={vi.fn()} />);
    expect(screen.getByText(/standard folder/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Archive as tags" })).toBeNull();
  });
});
