import { describe, expect, it } from "vitest";
import { isMasterKind, masterSchema } from "./master-data";

describe("master data validation", () => {
  it("trims and validates required names and codes", () => {
    expect(
      masterSchema.parse({
        kind: "entities",
        name: "  Entity  ",
        code: "  E1  ",
        isActive: true,
      }),
    ).toMatchObject({ name: "Entity", code: "E1" });
    expect(
      masterSchema.safeParse({
        kind: "claim-types",
        name: " ",
        code: "A",
        isActive: true,
      }).success,
    ).toBe(false);
  });

  it("requires a project entity and validates decimal length", () => {
    const project = {
      kind: "projects",
      name: "Project",
      code: "P",
      isActive: true,
      entityId: "123e4567-e89b-42d3-a456-426614174000",
      section: "",
      state: "",
      chainage: "",
      nhNumber: "",
      tollPlaza: "",
      lengthKm: "12.345",
    };
    expect(masterSchema.safeParse(project).success).toBe(true);
    for (const lengthKm of ["-1", "1.2345", "1000000000"]) {
      expect(masterSchema.safeParse({ ...project, lengthKm }).success).toBe(
        false,
      );
    }
    expect(
      masterSchema.safeParse({ ...project, entityId: "invalid" }).success,
    ).toBe(false);
  });

  it("rejects unknown categories and party kinds", () => {
    expect(isMasterKind("toString")).toBe(false);
    expect(
      masterSchema.safeParse({
        kind: "parties",
        name: "Party",
        partyKind: "unknown",
        isActive: true,
      }).success,
    ).toBe(false);
  });
});
