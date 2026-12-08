import { fireEvent, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithIntl } from "@/test/intl";
import { RemoteImagesSection } from "../RemoteImagesSection";

const { state, update } = vi.hoisted(() => ({
  state: { settings: { mode: "proxy", proxy_available: true, senders: [] as string[] } },
  update: vi.fn(),
}));
vi.mock("@/hooks/useRemoteImages", () => ({
  useRemoteImageSettings: () => ({ data: state.settings }),
  useUpdateRemoteImages: () => ({ mutate: update, isPending: false }),
}));

describe("Settings → Reading → Remote images", () => {
  beforeEach(() => {
    update.mockReset();
    state.settings = { mode: "proxy", proxy_available: true, senders: [] };
  });

  it("offers three modes; the proxy one only when the server has it", () => {
    const { unmount } = renderWithIntl(<RemoteImagesSection />);
    const select = screen.getByRole("combobox", { name: "Remote images" }) as HTMLSelectElement;
    expect(select.value).toBe("proxy");
    expect(Array.from(select.options).map((o) => [o.textContent, o.disabled])).toEqual([
      ["Load through the image proxy", false],
      ["Only from contacts and allowed senders", false],
      ["Never automatically", false],
    ]);
    fireEvent.change(select, { target: { value: "never" } });
    expect(update).toHaveBeenCalledWith({ mode: "never" }, expect.anything());
    unmount();

    // Without the proxy the default is blocked, and the proxy mode is not offered.
    state.settings = { mode: "never", proxy_available: false, senders: [] };
    renderWithIntl(<RemoteImagesSection />);
    const off = screen.getByRole("combobox", { name: "Remote images" }) as HTMLSelectElement;
    expect(off.value).toBe("never");
    expect(off.options[0].disabled).toBe(true);
    expect(screen.getByText(/This server has no image proxy/)).toBeTruthy();
  });

  it("only from contacts and allowed senders: add and remove addresses and domains", () => {
    state.settings = { mode: "known", proxy_available: true, senders: ["@shop.example", "anna@example.com"] };
    renderWithIntl(<RemoteImagesSection />);
    const list = screen.getByRole("list", { name: "Allowed senders" });
    expect(within(list).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["@shop.example", "anna@example.com"]);

    const input = screen.getByRole("textbox", { name: "Allowed senders" });
    fireEvent.change(input, { target: { value: "Example.org" } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    expect(update).toHaveBeenLastCalledWith({ senders: ["@shop.example", "anna@example.com", "@example.org"] }, expect.anything());

    fireEvent.change(input, { target: { value: "not an address" } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    expect(update).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/Enter an address/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Remove @shop.example" }));
    expect(update).toHaveBeenLastCalledWith({ senders: ["anna@example.com"] }, expect.anything());
  });

  it("the list is not shown in the other modes", () => {
    renderWithIntl(<RemoteImagesSection />);
    expect(screen.queryByRole("textbox", { name: "Allowed senders" })).toBeNull();
  });
});
