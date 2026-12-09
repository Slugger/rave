import { vi } from "vitest";
import type { ChatState } from "@/types/chat";

export const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

export const notFound = () => json(404, { error: { code: "NOT_FOUND", message: "Not found", status: 404 } });

export const CHAT_ON: ChatState = {
  mode: "internal",
  server_name: "chat.example.com",
  connected: true,
  user_id: "@alice:chat.example.com",
  bridges_available: true,
};

type Handler = (body: unknown, method: string) => Response | Promise<Response> | undefined;

/**
 * A fake Rave API for chat tests: `routes` maps "METHOD /path" (path after
 * /api, query included) to a handler; anything else is a 404.
 */
export function stubChatServer(routes: Record<string, Handler>) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input).replace(/^.*\/api/, "");
    const method = init?.method ?? "GET";
    const raw = init?.body;
    const body = raw instanceof FormData ? raw : raw ? JSON.parse(String(raw)) : undefined;
    const handler = routes[`${method} ${path}`];
    const res = handler ? await handler(body, method) : undefined;
    return res ?? notFound();
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

export const callsTo = (fetchMock: ReturnType<typeof vi.fn>, method: string, path: string) =>
  fetchMock.mock.calls.filter(
    ([input, init]) => String(input).endsWith(`/api${path}`) && ((init as RequestInit | undefined)?.method ?? "GET") === method,
  );
