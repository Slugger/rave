import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ServerStatus } from "@/hooks/useStatus";
import { StatusSettings, RELEASES_URL } from "../StatusSettings";

const h = vi.hoisted(() => ({
  rebuild: vi.fn(),
  clear: vi.fn(async () => {}),
  status: null as unknown,
}));

vi.mock("@/hooks/useStatus", () => ({
  useServerStatus: () => ({ data: h.status, isLoading: false, isError: false }),
  useRebuildSearchIndex: () => ({ mutate: h.rebuild, isPending: false }),
}));
vi.mock("@/hooks/useQuota", () => ({
  useQuota: () => ({ data: { usage_bytes: 3 * 1024 * 1024, limit_bytes: 1024 * 1024 * 1024 }, isLoading: false }),
}));
vi.mock("@/lib/clearLocalCache", () => ({ clearLocalCache: h.clear }));

const now = Math.floor(Date.now() / 1000);
const status = (over: Partial<ServerStatus["storage"]> = {}): ServerStatus => ({
  version: "0.3.0",
  sync: { idle: "connected", idle_since: now - 3600, idle_error: null, worker_running: true, last_sync: now - 30, last_error: null, last_error_at: null },
  background: { enabled: true, remembered: true, watching: true, last_client: now },
  push: { available: true, devices: 2, last_sent: now - 120 },
  storage: { database_bytes: 5 * 1024 * 1024, search_index_bytes: 2048, messages_cached: 1200, bodies_cached: 300, indexed: 1190, rebuild_progress: null, ...over },
});

function renderIt() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <StatusSettings />
    </QueryClientProvider>,
  );
}

describe("StatusSettings", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    h.rebuild.mockReset();
    h.clear.mockClear();
    h.status = status();
  });

  it("shows sync, push, storage and version", () => {
    renderIt();
    expect(screen.getByText("Connected")).toBeDefined();
    expect(screen.getByText("Just now")).toBeDefined();
    expect(screen.getByText("Watching")).toBeDefined();
    expect(screen.getByText("2 devices")).toBeDefined();
    expect(screen.getByText("Last sent 2 min ago")).toBeDefined();
    expect(screen.getByText("3.0 MB of 1.00 GB")).toBeDefined();
    expect(screen.getByText("5.0 MB")).toBeDefined();
    expect(screen.getByText("0.3.0")).toBeDefined();
    expect(screen.getByRole("link", { name: /Open on GitHub/ }).getAttribute("href")).toBe(RELEASES_URL);
  });

  it("rebuilds the search index only after confirming", () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
    renderIt();
    const button = screen.getByRole("button", { name: /Rebuild search index/ });
    fireEvent.click(button);
    expect(h.rebuild).not.toHaveBeenCalled();
    fireEvent.click(button);
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(h.rebuild).toHaveBeenCalled();
  });

  it("shows progress while the index is rebuilt", () => {
    h.status = status({ rebuild_progress: 500 });
    renderIt();
    expect(screen.getByText(/Rebuilding: 500 messages indexed so far/)).toBeDefined();
    expect((screen.getByRole("button", { name: /Rebuilding/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("clears the local cache and reloads after confirming", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const reload = vi.fn();
    vi.spyOn(window, "location", "get").mockReturnValue({ ...window.location, reload } as Location);
    renderIt();
    fireEvent.click(screen.getByRole("button", { name: /Clear local cache/ }));
    await waitFor(() => expect(reload).toHaveBeenCalled());
    expect(h.clear).toHaveBeenCalled();
  });

  it("shows attachment indexing and whether the mail server is still searched", () => {
    h.status = {
      ...status(),
      search: {
        tika: "connected",
        attachments: { messages: 400, done: 150, failed: 2, retrying: 1, attachments: 230 },
        server_search: "auto",
        index_complete: false,
      },
    };
    const { unmount } = renderIt();
    expect(screen.getByText("Tika connected")).toBeDefined();
    expect(screen.getByText(/150 of 400 messages with attachments read, 230 attachments indexed/)).toBeDefined();
    expect(screen.getByText(/2 could not be read\. 1 will be tried again\./)).toBeDefined();
    expect(screen.getByText("Also asked until Rave's own index covers the mailbox")).toBeDefined();
    unmount();

    h.status = {
      ...status(),
      search: {
        tika: "unreachable",
        attachments: { messages: 400, done: 400, failed: 0, retrying: 0, attachments: 512 },
        server_search: "auto",
        index_complete: true,
      },
    };
    const second = renderIt();
    expect(screen.getByText("Tika unreachable")).toBeDefined();
    expect(screen.getByText(/All 400 messages with attachments read, 512 attachments indexed/)).toBeDefined();
    expect(screen.getByText("Not needed")).toBeDefined();
    second.unmount();

    h.status = { ...status(), search: { tika: "off", attachments: null, server_search: "off", index_complete: false } };
    renderIt();
    expect(screen.getByText(/Not set up on this server \(TIKA_URL\)/)).toBeDefined();
    expect(screen.getByText("Not used (SERVER_SEARCH=off)")).toBeDefined();
  });

  it("names a failing live connection", () => {
    h.status = { ...status(), sync: { ...status().sync, idle: "error", idle_error: "connection refused", idle_since: now } };
    renderIt();
    expect(screen.getByText("Reconnecting")).toBeDefined();
    expect(screen.getByText(/connection refused/)).toBeDefined();
  });
});
