import { describe, expect, test } from "vitest";

import {
  ASSIGNMENTS,
  HO_ACCOUNT,
  PROJECT_MANAGER_ACCOUNTS,
  STANDARD_PROJECT_CODES,
  USERNAME_PATTERN,
  validateAssignments,
} from "@/prisma/seed/assignments";

describe("project-manager assignment data", () => {
  test("contains exactly 28 explicit grants for 18 unique accounts", () => {
    expect(ASSIGNMENTS).toHaveLength(28);
    expect(PROJECT_MANAGER_ACCOUNTS).toHaveLength(18);
    expect(
      new Set(ASSIGNMENTS.map((assignment) => assignment.email)).size,
    ).toBe(18);
  });

  test("every username is the email local part and passes login validation", () => {
    for (const account of PROJECT_MANAGER_ACCOUNTS) {
      expect(account.username).toBe(account.email.split("@")[0]);
      expect(account.username).toMatch(USERNAME_PATTERN);
      expect(account.email.endsWith("@nhit.co.in")).toBe(true);
    }
    expect(HO_ACCOUNT.username).toBe("laxmikhilnani.os");
    expect(HO_ACCOUNT.email).toBe("laxmikhilnani.os@nhit.co.in");
    expect(HO_ACCOUNT.email.split("@")[0]).toBe(HO_ACCOUNT.username);
    expect(HO_ACCOUNT.username).toMatch(USERNAME_PATTERN);
  });

  test("every standard project is granted exactly once and no code is unknown", () => {
    const granted = ASSIGNMENTS.map((assignment) => assignment.projectCode);
    expect(new Set(granted).size).toBe(28);
    expect([...granted].sort()).toEqual([...STANDARD_PROJECT_CODES].sort());
    expect(STANDARD_PROJECT_CODES).toHaveLength(28);
  });

  test("the documented business mappings resolve exactly", () => {
    const codesFor = (username: string) =>
      PROJECT_MANAGER_ACCOUNTS.find((account) => account.username === username)
        ?.projectCodes.slice()
        .sort();

    expect(codesFor("shreejitnair")).toEqual(["AS", "PA"]);
    expect(codesFor("vivekchoudhary")).toEqual(["ACT"]);
    expect(
      ASSIGNMENTS.filter((assignment) => assignment.projectCode === "ACT"),
    ).toHaveLength(1);
    expect(codesFor("krishnarao")).toEqual([
      "APA",
      "APTNK",
      "CM",
      "GDK",
      "NR",
      "RH",
    ]);
    expect(codesFor("pm.assam")).toEqual(["KP", "KRK"]);
    expect(codesFor("ravindranm")).toEqual(["LK", "RKJL"]);
  });

  test("rejects duplicate grants and unknown project codes", () => {
    const duplicate = {
      username: "shreejitnair",
      email: "shreejitnair@nhit.co.in",
      projectCode: "PA",
    };
    expect(() => validateAssignments([...ASSIGNMENTS, duplicate])).toThrow(
      /duplicate/i,
    );

    const unknown = {
      username: "someone",
      email: "someone@nhit.co.in",
      projectCode: "UNKNOWN",
    };
    expect(() =>
      validateAssignments([...ASSIGNMENTS.slice(1), unknown]),
    ).toThrow(/unknown project code/i);
  });

  test("rejects a username that differs from its email local part", () => {
    const mismatch = {
      username: "not.the.email",
      email: "shreejitnair@nhit.co.in",
      projectCode: "PA",
    };
    expect(() =>
      validateAssignments([...ASSIGNMENTS.slice(1), mismatch]),
    ).toThrow(/local part/i);
  });
});
