import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  currentBusinessDate,
  evaluateFutureDate,
} from "@/lib/validation/dates";

describe("currentBusinessDate", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("uses the supplied IANA timezone at the day boundary", () => {
    expect(
      currentBusinessDate(new Date("2026-12-06T18:29:59.000Z"), "Asia/Kolkata"),
    ).toBe("2026-12-06");
    expect(
      currentBusinessDate(new Date("2026-12-06T18:30:00.000Z"), "Asia/Kolkata"),
    ).toBe("2026-12-07");
  });

  it("defaults to APP_TIMEZONE and falls back to Asia/Kolkata", () => {
    vi.stubEnv("APP_TIMEZONE", "");
    expect(currentBusinessDate(new Date("2026-12-06T19:00:00.000Z"))).toBe(
      "2026-12-07",
    );

    vi.stubEnv("APP_TIMEZONE", "UTC");
    expect(currentBusinessDate(new Date("2026-12-06T19:00:00.000Z"))).toBe(
      "2026-12-06",
    );
  });

  it("formats an instant in a different timezone", () => {
    expect(
      currentBusinessDate(
        new Date("2026-12-06T02:00:00.000Z"),
        "America/New_York",
      ),
    ).toBe("2026-12-05");
  });
});

describe("evaluateFutureDate", () => {
  it("warns for tomorrow under the warn policy", () => {
    expect(evaluateFutureDate("2026-12-07", "2026-12-06", "warn")).toEqual({
      state: "warn",
    });
  });

  it("blocks for tomorrow under the block policy", () => {
    expect(evaluateFutureDate("2026-12-07", "2026-12-06", "block")).toEqual({
      state: "block",
    });
  });

  it("accepts today and past dates under either policy", () => {
    for (const futureDatePolicy of ["warn", "block"] as const) {
      expect(
        evaluateFutureDate("2026-12-06", "2026-12-06", futureDatePolicy),
      ).toEqual({ state: "ok" });
      expect(
        evaluateFutureDate("2026-12-05", "2026-12-06", futureDatePolicy),
      ).toEqual({ state: "ok" });
    }
  });

  it("treats a year boundary as future", () => {
    expect(evaluateFutureDate("2027-01-01", "2026-12-31", "block")).toEqual({
      state: "block",
    });
  });

  it("evaluates only the letter date, never a matter due date", () => {
    expect(evaluateFutureDate).toHaveLength(3);

    const source = readFileSync(
      new URL("../lib/validation/dates.ts", import.meta.url),
      "utf8",
    );
    expect(source).not.toMatch(/dueDate/);
  });
});
