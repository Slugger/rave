import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { MessageHeader } from "@/types/message";
import { MessageListItem } from "../MessageListItem";

const { senderImage } = vi.hoisted(() => ({ senderImage: { value: undefined as string | undefined } }));
vi.mock("@/hooks/useSenderImage", () => ({ useSenderImage: () => senderImage.value }));
vi.mock("@/hooks/useMessages", () => ({
  useUpdateFlags: () => ({ mutate: vi.fn() }),
  usePrefetchMessage: () => vi.fn(),
}));

const message = {
  uid: 7,
  folder_id: "f",
  folder_name: "INBOX",
  subject: "Hello",
  from_address: "news@shop.example",
  from_name: "Shop",
  to_addresses: "",
  date: "2026-12-01T10:00:00Z",
  flags: "",
  size: 1,
  has_attachments: false,
  snippet: "",
  reaction: null,
  tags: [],
  thread_count: 1,
  unread_count: 0,
} as unknown as MessageHeader;

function row(props: Partial<React.ComponentProps<typeof MessageListItem>> = {}) {
  return render(
    <MessageListItem
      message={message}
      isSelected={false}
      density="comfortable"
      onClick={vi.fn()}
      bulkSelectMode={false}
      isBulkSelected={false}
      onBulkToggle={vi.fn()}
      effectiveAnimationMode="medium"
      {...props}
    />,
  );
}

describe("sender circles in the message list", () => {
  it("phones show the circle by default", () => {
    row({ mobile: true });
    expect(screen.getByTestId("avatar-flipper")).toBeTruthy();
    expect(screen.getByText("S")).toBeTruthy();
  });

  it("phones without circles keep a small selection box", () => {
    const toggle = vi.fn();
    row({ mobile: true, showAvatar: false, onBulkToggle: toggle });
    expect(screen.queryByTestId("avatar-flipper")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Select" }));
    expect(toggle).toHaveBeenCalledWith(7);
  });

  it("wider layouts show none by default, and the avatar when switched on (both densities)", () => {
    const { unmount } = row();
    expect(screen.queryByTestId("sender-avatar")).toBeNull();
    unmount();
    const comfortable = row({ showAvatar: true });
    expect(screen.getByTestId("sender-avatar").className).toContain("size-9");
    comfortable.unmount();
    row({ showAvatar: true, density: "compact" });
    expect(screen.getByTestId("sender-avatar").className).toContain("size-6");
  });

  it("the image covers the letter, and the letter shows again when it fails to load", () => {
    senderImage.value = "/api/avatars/img/abc?v=1";
    try {
      row({ showAvatar: true });
      const img = screen.getByTestId("sender-image") as HTMLImageElement;
      expect(img.getAttribute("src")).toBe("/api/avatars/img/abc?v=1");
      expect(screen.getByText("S")).toBeTruthy();
      fireEvent.error(img);
      expect(screen.queryByTestId("sender-image")).toBeNull();
    } finally {
      senderImage.value = undefined;
    }
  });
});

describe("selecting on a phone flips the circle", () => {
  it("shows the check on the back when selected and flips back when deselected", () => {
    senderImage.value = "/api/avatars/img/abc?v=1";
    try {
      const { rerender } = row({ mobile: true, bulkSelectMode: true });
      const flipper = screen.getByTestId("avatar-flipper");
      expect(flipper.dataset.flipped).toBe("false");
      expect(flipper.className).not.toContain("rotateY(180deg)");
      expect(flipper.className).toContain("transition-transform");
      // The image stays on the front side, the check is on the back.
      expect(screen.getByTestId("sender-image")).toBeTruthy();
      expect(screen.getByTestId("avatar-check").querySelector("svg")).toBeTruthy();

      const props = {
        message,
        isSelected: false,
        density: "comfortable" as const,
        onClick: vi.fn(),
        bulkSelectMode: true,
        onBulkToggle: vi.fn(),
        effectiveAnimationMode: "medium" as const,
        mobile: true,
      };
      rerender(<MessageListItem {...props} isBulkSelected />);
      expect(screen.getByTestId("avatar-flipper").dataset.flipped).toBe("true");
      expect(screen.getByTestId("avatar-flipper").className).toContain("[transform:rotateY(180deg)]");
      expect(screen.getByRole("button", { name: "Deselect" }).getAttribute("aria-pressed")).toBe("true");

      rerender(<MessageListItem {...props} isBulkSelected={false} />);
      expect(screen.getByTestId("avatar-flipper").dataset.flipped).toBe("false");
    } finally {
      senderImage.value = undefined;
    }
  });

  it("with animations off it turns at once", () => {
    row({ mobile: true, bulkSelectMode: true, isBulkSelected: true, effectiveAnimationMode: "off" });
    const flipper = screen.getByTestId("avatar-flipper");
    expect(flipper.dataset.flipped).toBe("true");
    expect(flipper.className).not.toContain("transition-transform");
  });
});
