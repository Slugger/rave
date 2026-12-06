import { describe, expect, it } from "vitest";
import { isWebcalHref, webcalFromSearch, withoutWebcal } from "../webcal";
import { isReadOnlyEvent, subscriptionCalendarId } from "@/components/calendar/calendarUtils";

describe("webcal: links", () => {
  it("knows a webcal link", () => {
    expect(isWebcalHref("webcal://calendar.example.com/team.ics")).toBe(true);
    expect(isWebcalHref(" WEBCALS://calendar.example.com/team.ics")).toBe(true);
    expect(isWebcalHref("https://calendar.example.com/team.ics")).toBe(false);
    expect(isWebcalHref("webcal:")).toBe(false);
    expect(isWebcalHref(null)).toBe(false);
  });

  it("reads the link the app was opened with, and drops it", () => {
    const search = "?webcal=webcal%3A%2F%2Fcalendar.example.com%2Fteam.ics&x=1";
    expect(webcalFromSearch(search)).toBe("webcal://calendar.example.com/team.ics");
    expect(webcalFromSearch("?webcal=javascript%3Aalert(1)")).toBeNull();
    expect(webcalFromSearch("?mailto=x")).toBeNull();
    expect(withoutWebcal(search)).toBe("?x=1");
    expect(withoutWebcal("?webcal=a")).toBe("");
  });
});

describe("read-only events", () => {
  it("are those of read-only Google calendars and subscriptions", () => {
    expect(isReadOnlyEvent({ source: "subscription" })).toBe(true);
    expect(isReadOnlyEvent({ source: "google-readonly" })).toBe(true);
    expect(isReadOnlyEvent({ source: "google" })).toBe(false);
    expect(isReadOnlyEvent({ source: "manual" })).toBe(false);
    expect(subscriptionCalendarId("cal:12:9f3a")).toBe(12);
    expect(subscriptionCalendarId("google:1:abc")).toBeNull();
  });
});
