import { afterEach, describe, expect, it, vi } from "vitest";
import en from "@/messages/en.json";
import { ApiRequestError, errorMessage, localizeApiError, SERVER_ERROR_KEYS } from "@/lib/apiErrors";
import { setTestLocale } from "@/test/intl";
import { apiPost } from "@/lib/api";

describe("server error codes", () => {
  it("every code has an English text", () => {
    for (const key of Object.values(SERVER_ERROR_KEYS)) {
      expect(en.errors.server[key], key).toBeTruthy();
    }
  });

  it("translates known codes, with the detail", () => {
    setTestLocale("sv");
    expect(localizeApiError({ code: "INVALID_CREDENTIALS", message: "Invalid credentials" })).toBe(
      "Fel e-postadress eller lösenord",
    );
    expect(localizeApiError({ code: "FOLDER_EXISTS", message: "IMAP create_folder failed: NO [ALREADYEXISTS]" })).toBe(
      "Det finns redan en mapp med det namnet",
    );
    expect(
      localizeApiError({ code: "SEND_REJECTED", message: "Failed to send email: Rejected by server: 554 no", detail: "554 no" }),
    ).toBe("E-postservern avvisade meddelandet: 554 no");
    expect(localizeApiError({ code: "ATTACHMENT_TOO_LARGE", message: "File 'a.zip' exceeds…", detail: "a.zip" })).toBe(
      "a.zip är större än 25 MB",
    );
  });

  it("a response Rave could not parse is not called unreachable", () => {
    setTestLocale("sv");
    const text = localizeApiError({ code: "SERVER_PROTOCOL", message: "The server answered in a way Rave could not read" });
    expect(text).toBe(
      "E-postservern svarade på ett sätt som Rave inte kunde läsa. Om det fortsätter, rapportera gärna vilken serverprogramvara den kör.",
    );
    expect(text).not.toBe(localizeApiError({ code: "SERVER_UNREACHABLE", message: "x" }));
  });

  it("shows the server's message for unknown and generic codes", () => {
    setTestLocale("sv");
    expect(localizeApiError({ code: "SOMETHING_NEW", message: "Something new went wrong" })).toBe("Something new went wrong");
    expect(localizeApiError({ code: "BAD_REQUEST", message: "Invalid search" })).toBe("Invalid search");
    expect(localizeApiError({})).toBe("Ett oväntat fel inträffade");
  });

  it("is English in English", () => {
    expect(localizeApiError({ code: "QUOTA_EXCEEDED", message: "x" })).toBe(
      "Your mailbox is full. Delete some mail and try again.",
    );
  });

  it("keeps the code, status, detail and server message on the error", () => {
    setTestLocale("sv");
    const err = new ApiRequestError({ code: "DRAFT_SAVE_FAILED", message: "Could not save the draft", detail: "NO" }, 503);
    expect(err).toBeInstanceOf(Error);
    expect(err.message).toBe("Utkastet kunde inte sparas: NO");
    expect(err.code).toBe("DRAFT_SAVE_FAILED");
    expect(err.status).toBe(503);
    expect(err.serverMessage).toBe("Could not save the draft");
  });

  it("errorMessage: network failures and other errors", () => {
    setTestLocale("sv");
    expect(errorMessage(new TypeError("Failed to fetch"))).toBe("Det gick inte att nå servern");
    expect(errorMessage(new Error("boom"))).toBe("boom");
    expect(errorMessage("?")).toBe("Ett oväntat fel inträffade");
  });
});

describe("API requests", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("throw the server's error in the language shown, keeping the code", async () => {
    vi.stubGlobal("fetch", async () =>
      new Response(JSON.stringify({ error: { code: "FOLDER_NAME_EMPTY", message: "Folder name cannot be empty", status: 400 } }), {
        status: 400,
      }),
    );
    setTestLocale("sv");
    await expect(apiPost("/folders", { name: " " })).rejects.toMatchObject({
      message: "Ange ett mappnamn",
      code: "FOLDER_NAME_EMPTY",
      status: 400,
    });
  });

  it("survive a proxy's HTML error page", async () => {
    vi.stubGlobal("fetch", async () => new Response("<html>Bad gateway</html>", { status: 502 }));
    await expect(apiPost("/folders", {})).rejects.toMatchObject({ message: "An unexpected error occurred", status: 502 });
  });
});
