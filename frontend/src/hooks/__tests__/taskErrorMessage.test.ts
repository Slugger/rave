import { describe, expect, it } from "vitest";
import { ApiRequestError } from "@/lib/apiErrors";
import { taskErrorMessage } from "@/hooks/useTasks";
import en from "@/messages/en.json";

describe("taskErrorMessage", () => {
  it("says a task server out of reach is not reachable, not that it refused", () => {
    const err = new ApiRequestError({ code: "TASK_SERVER_UNREACHABLE", message: "Couldn't reach the task server", detail: "connect" }, 502);
    expect(taskErrorMessage(err)).toBe(en.tasks.unreachable);
  });

  it("keeps the conflict text", () => {
    expect(taskErrorMessage(new ApiRequestError({ code: "TASK_CONFLICT" }, 409))).toBe(en.tasks.conflict);
  });
});
