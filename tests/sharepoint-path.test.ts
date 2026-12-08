import { describe, expect, it } from "vitest";

import {
  assertSharePointDocumentPath,
  buildSharePointStoragePath,
  encodeGraphPath,
} from "@/lib/documents/sharepoint-path";

const MATTER_ID = "123e4567-e89b-42d3-a456-426614174000";
const ENTITY_CODE = "NHIT-EASTERN";

describe("buildSharePointStoragePath", () => {
  it("builds the exact fixed hierarchy with the server entity code first", () => {
    expect(
      buildSharePointStoragePath({
        entityCode: ENTITY_CODE,
        projectCode: "NH48",
        matterId: MATTER_ID,
        fileName: "letter.pdf",
      }),
    ).toBe(`NHIT-EASTERN/NH48/Claims/${MATTER_ID}/documents/letter.pdf`);
  });

  it("keeps safe punctuation and internal spaces in every server segment", () => {
    expect(
      buildSharePointStoragePath({
        entityCode: "NHIT EASTERN-1",
        projectCode: "NH-48",
        matterId: MATTER_ID,
        fileName: "letter 50% #1.pdf",
      }),
    ).toBe(
      `NHIT EASTERN-1/NH-48/Claims/${MATTER_ID}/documents/letter 50% #1.pdf`,
    );
  });

  it("accepts any safe Matter.id segment supplied by the server", () => {
    expect(
      buildSharePointStoragePath({
        entityCode: ENTITY_CODE,
        projectCode: "NH48",
        matterId: "matter-1",
        fileName: "letter.pdf",
      }),
    ).toBe("NHIT-EASTERN/NH48/Claims/matter-1/documents/letter.pdf");
  });

  it.each([
    ["entity traversal", "..", "NH48", MATTER_ID, "letter.pdf"],
    ["entity slash", "NHIT/EASTERN", "NH48", MATTER_ID, "letter.pdf"],
    ["entity backslash", "NHIT\\EASTERN", "NH48", MATTER_ID, "letter.pdf"],
    ["entity control", "NHIT\u0007EASTERN", "NH48", MATTER_ID, "letter.pdf"],
    ["entity empty", "", "NH48", MATTER_ID, "letter.pdf"],
    ["entity whitespace", "  ", "NH48", MATTER_ID, "letter.pdf"],
    ["entity dot", ".", "NH48", MATTER_ID, "letter.pdf"],
    ["entity trailing dot", "NHIT-EASTERN.", "NH48", MATTER_ID, "letter.pdf"],
    ["project traversal", ENTITY_CODE, "..", MATTER_ID, "letter.pdf"],
    ["project slash", ENTITY_CODE, "NH/48", MATTER_ID, "letter.pdf"],
    ["project backslash", ENTITY_CODE, "NH\\48", MATTER_ID, "letter.pdf"],
    ["project control", ENTITY_CODE, "NH\u000748", MATTER_ID, "letter.pdf"],
    ["project empty", ENTITY_CODE, "", MATTER_ID, "letter.pdf"],
    ["project whitespace", ENTITY_CODE, "  ", MATTER_ID, "letter.pdf"],
    ["project dot", ENTITY_CODE, ".", MATTER_ID, "letter.pdf"],
    ["matter traversal", ENTITY_CODE, "NH48", `../${MATTER_ID}`, "letter.pdf"],
    ["matter slash", ENTITY_CODE, "NH48", "matter/other", "letter.pdf"],
    ["matter empty", ENTITY_CODE, "NH48", "", "letter.pdf"],
    ["file traversal", ENTITY_CODE, "NH48", MATTER_ID, "../escape.pdf"],
    ["file dot dot", ENTITY_CODE, "NH48", MATTER_ID, ".."],
    ["file dot", ENTITY_CODE, "NH48", MATTER_ID, "."],
    ["file slash", ENTITY_CODE, "NH48", MATTER_ID, "folder/file.pdf"],
    ["file backslash", ENTITY_CODE, "NH48", MATTER_ID, "folder\\file.pdf"],
    ["file control", ENTITY_CODE, "NH48", MATTER_ID, "letter\u0000.pdf"],
    ["file empty", ENTITY_CODE, "NH48", MATTER_ID, ""],
    ["file trailing space", ENTITY_CODE, "NH48", MATTER_ID, "letter.pdf "],
    ["file trailing dot", ENTITY_CODE, "NH48", MATTER_ID, "letter.pdf."],
  ])("rejects %s", (_label, entityCode, projectCode, matterId, fileName) => {
    expect(() =>
      buildSharePointStoragePath({
        entityCode,
        projectCode,
        matterId,
        fileName,
      }),
    ).toThrow(/invalid|safe|entity|project|matter|file/i);
  });

  it("enforces the exact document hierarchy at the store boundary", () => {
    expect(() =>
      assertSharePointDocumentPath(
        `NHIT-EASTERN/NH48/Claims/${MATTER_ID}/documents/letter.pdf`,
      ),
    ).not.toThrow();
    expect(() =>
      assertSharePointDocumentPath(
        `ANOTHER-ENTITY/NH48/Claims/${MATTER_ID}/documents/letter.pdf`,
      ),
    ).not.toThrow();
    expect(() =>
      assertSharePointDocumentPath(
        `NHIT-EASTERN/NH48/Wrong/${MATTER_ID}/documents/letter.pdf`,
      ),
    ).toThrow(/documentPath/i);
    expect(() =>
      assertSharePointDocumentPath(
        `NHIT-EASTERN/NH48/Claims/${MATTER_ID}/documents`,
      ),
    ).toThrow(/documentPath/i);
  });

  it("rejects an unsafe entity segment at the store boundary", () => {
    expect(() =>
      assertSharePointDocumentPath(
        `../NH48/Claims/${MATTER_ID}/documents/letter.pdf`,
      ),
    ).toThrow(/invalid/i);
    expect(() =>
      assertSharePointDocumentPath(
        `NHIT/EASTERN/NH48/Claims/${MATTER_ID}/documents/letter.pdf`,
      ),
    ).toThrow(/invalid|documentPath/i);
  });

  it("encodes each Graph path segment exactly once", () => {
    const path = buildSharePointStoragePath({
      entityCode: "NHIT EASTERN",
      projectCode: "NH-48",
      matterId: MATTER_ID,
      fileName: "letter 50% #1.pdf",
    });

    expect(encodeGraphPath(path)).toBe(
      `NHIT%20EASTERN/NH-48/Claims/${MATTER_ID}/documents/letter%2050%25%20%231.pdf`,
    );
    expect(encodeGraphPath(path)).not.toContain("%2525");
    expect(encodeGraphPath("literal%2e%2e")).toBe("literal%252e%252e");
  });

  it("refuses to encode an unsafe path", () => {
    expect(() => encodeGraphPath("NHIT-EASTERN/../escape.pdf")).toThrow(
      /invalid/i,
    );
    expect(() => encodeGraphPath("NHIT-EASTERN/Claims\\escape.pdf")).toThrow(
      /invalid/i,
    );
    expect(() => encodeGraphPath("")).toThrow(/invalid/i);
  });
});
