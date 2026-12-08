import { describe, expect, it } from "vitest";
import {
  formatMatterNumber,
  matterNumberPrefix,
  nextMatterSequence,
} from "./matter-number";
import { sanitizePathSegment } from "./storage-paths";

describe("matter numbers", () => {
  it("formats project code, year, and a padded sequence", () => {
    expect(formatMatterNumber(" nwppl-p1 ", 2026, 7)).toBe("NWPPL-P1-2026-007");
  });

  it("continues from the highest sequence for the same project and year only", () => {
    const prefix = matterNumberPrefix("P1", 2026);

    expect(nextMatterSequence(prefix, [])).toBe(1);
    expect(
      nextMatterSequence(prefix, [
        "P1-2026-002",
        "P1-2026-010",
        "P1-2025-099",
        "P10-2026-050",
        "P1-2026-abc",
      ]),
    ).toBe(11);
  });
});

describe("document path segments", () => {
  it("strips separators and traversal from user-supplied names", () => {
    expect(sanitizePathSegment("../../etc/passwd")).toBe("etc_passwd");
    expect(sanitizePathSegment("NHAI letter (final).pdf")).toBe(
      "NHAI_letter_final_.pdf",
    );
    expect(sanitizePathSegment("...")).toBe("file");
  });
});
