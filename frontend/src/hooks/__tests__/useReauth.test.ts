import { describe, expect, it, vi } from "vitest";
import { ApiRequestError } from "@/lib/apiErrors";
import { createReauthStore, withReauth } from "@/hooks/useReauth";

const reauthRequired = () => new ApiRequestError({ code: "REAUTH_REQUIRED", message: "again", status: 401 });

describe("withReauth", () => {
  it("asks once, then runs the call again", async () => {
    const store = createReauthStore();
    const call = vi.fn().mockRejectedValueOnce(reauthRequired()).mockResolvedValueOnce("done");
    const result = withReauth(store, call);
    await vi.waitFor(() => expect(store.getState().pending).not.toBeNull());
    store.getState().finish(true);
    expect(await result).toBe("done");
    expect(call).toHaveBeenCalledTimes(2);
  });

  it("gives up when the dialog is cancelled", async () => {
    const store = createReauthStore();
    const call = vi.fn().mockRejectedValue(reauthRequired());
    const result = withReauth(store, call);
    await vi.waitFor(() => expect(store.getState().pending).not.toBeNull());
    store.getState().finish(false);
    await expect(result).rejects.toMatchObject({ code: "REAUTH_REQUIRED" });
    expect(call).toHaveBeenCalledTimes(1);
  });

  it("does not ask for other errors", async () => {
    const store = createReauthStore();
    const call = vi.fn().mockRejectedValue(new ApiRequestError({ code: "INVALID_CODE", message: "no", status: 422 }));
    await expect(withReauth(store, call)).rejects.toMatchObject({ code: "INVALID_CODE" });
    expect(store.getState().pending).toBeNull();
  });
});
