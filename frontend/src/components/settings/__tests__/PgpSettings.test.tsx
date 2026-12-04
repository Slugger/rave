import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { renderWithIntl } from "@/test/intl";
import { PgpSettings } from "../PgpSettings";

vi.mock("@/hooks/usePgp", () => ({
  usePgpKeys: () => ({
    data: [{ id: "k1", fingerprint: "ABCD1234ABCD1234", public_key: "pub", created_at: 1_764_000_000, identity_id: null }],
    isLoading: false,
  }),
  useStorePgpKey: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useDeletePgpKey: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock("@/lib/pgp/client", () => ({ generateKey: vi.fn() }));

describe("PgpSettings", () => {
  it("lists the keys in English", () => {
    render(<PgpSettings />);
    expect(screen.getByText("Your keys")).toBeDefined();
    expect(screen.getByText("1 key")).toBeDefined();
    expect(screen.getByText(/^Added /)).toBeDefined();
  });

  it("is in Swedish", () => {
    renderWithIntl(<PgpSettings />, { locale: "sv" });
    expect(screen.getByText("Dina nycklar")).toBeDefined();
    expect(screen.getByText("1 nyckel")).toBeDefined();
    expect(screen.getByText(/^Tillagd /)).toBeDefined();
    expect(screen.getByText("Skapa ny nyckel")).toBeDefined();
    expect(screen.getByRole("button", { name: "Ta bort" })).toBeDefined();
  });
});
