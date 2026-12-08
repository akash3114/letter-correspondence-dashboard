import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { validateAmountRules } from "@/lib/amount-revisions";
import { correspondenceSchema } from "@/lib/validation/correspondence";
import { matterFinancialsSchema } from "@/lib/validation/matter";

const read = (path: string) =>
  readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

function financialInput(overrides: Record<string, string> = {}) {
  return {
    subject: "Bridge repair claim",
    projectId: "project-1",
    claimTypeId: "claim-type-1",
    raisedById: "party-1",
    raisedAgainstId: "party-2",
    approvedAmount: "",
    currentClaimedAmount: "1000",
    settledAmount: "",
    ...overrides,
  };
}

describe("claim creation amount fields", () => {
  it("rejects a received amount greater than the claimed amount", () => {
    const result = matterFinancialsSchema.safeParse(
      financialInput({ approvedAmount: "1000", settledAmount: "1001" }),
    );

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues.map((issue) => issue.path[0])).toContain(
        "settledAmount",
      );
    }

    // The posted balance must never be negative under the revision rules either.
    expect(
      validateAmountRules(
        {
          currentClaimedAmount: BigInt(1000),
          approvedAmount: BigInt(1000),
          rejectedAmount: BigInt(0),
          settledAmount: BigInt(0),
        },
        "settledAmount",
        BigInt(1001),
      ),
    ).toBe("Received amount cannot exceed the claimed amount.");
  });

  it("allows claimed with no approved or received amount", () => {
    expect(matterFinancialsSchema.safeParse(financialInput()).success).toBe(
      true,
    );
  });

  it("rejects an approved amount greater than the claimed amount", () => {
    const result = matterFinancialsSchema.safeParse(
      financialInput({ approvedAmount: "1001" }),
    );

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues.map((issue) => issue.path[0])).toContain(
        "approvedAmount",
      );
    }
  });

  it("renders claimed as required, approved/received as optional, and balance as derived", () => {
    const form = read("components/matters/new-matter-form.tsx");

    expect(form).toMatch(/label="Claimed amount[^"]*"/);
    expect(form).toMatch(/name="claimedAmountCrore"[\s\S]*?required/);
    expect(form).toContain('name="approvedAmountCrore"');
    expect(form).toContain('name="receivedAmountCrore"');
    expect(form).toContain("Balance claimed");
    expect(form).not.toMatch(/name="balance[a-zA-Z]*"/);
  });

  it("derives the balance preview through the shared unclamped helper", () => {
    const form = read("components/matters/new-matter-form.tsx");

    expect(form).toContain('import { balanceClaimed } from "@/lib/financials"');
    expect(form).toContain("balanceClaimed(claimed, received)");
    expect(form).toContain("formatRupeesAsCroreInput(balance)");
    expect(form).toContain("invalid: balance < BigInt(0)");
    expect(form).not.toMatch(/value:\s*"0"/);
    expect(form).not.toContain("if (balance < BigInt(0))");
  });
});

describe("correspondence summary requirement", () => {
  const validCorrespondence = {
    direction: "INCOMING",
    letterTypeId: "letter-type-1",
    referenceNo: "NHAI/COS/2026/14",
    letterDate: "2099-12-31",
    receivedSentDate: "2099-12-31",
    fromPartyId: "party-1",
    toPartyId: "party-2",
    subject: "Notice of claim",
    summary: "",
    remarks: "",
    statedAmountCrore: "",
    referencedCorrespondenceIds: [],
  };

  it("rejects a blank document summary in Zod validation", () => {
    const result = correspondenceSchema.safeParse(validCorrespondence);

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues.map((issue) => issue.path[0])).toContain(
        "summary",
      );
    }
  });

  it("marks the document summary field required in the form", () => {
    const fields = read("components/matters/letter-fields.tsx");
    const summaryBlock = fields.slice(
      fields.indexOf('label="Summary"'),
      fields.indexOf('label="Remarks"'),
    );

    expect(summaryBlock).toContain("required");
  });
});

describe("claim creation persistence mapping", () => {
  it("maps claimed, approved and received form fields onto the matter amounts", () => {
    const actions = read("app/(workspace)/claims/actions.ts");

    expect(actions).toContain("claimedAmountCrore");
    expect(actions).toContain("approvedAmountCrore");
    expect(actions).toContain("receivedAmountCrore");
    expect(actions).toMatch(/initialClaimedAmount:[\s\S]*claimed/);
    expect(actions).toMatch(/approvedAmount:[\s\S]*approved/);
    expect(actions).toMatch(/settledAmount:[\s\S]*received/);
  });

  it("posts the optional priority, owner, HO handler and due date fields", () => {
    const form = read("components/matters/new-matter-form.tsx");

    expect(form).toContain("MATTER_PRIORITIES");
    expect(form).toContain('name="priority"');
    expect(form).toContain("options={options.owners}");
    expect(form).toContain('name="ownerUserId"');
    expect(form).toContain("options={options.hoHandlers}");
    expect(form).toContain('name="hoHandlerUserId"');
    expect(form).toContain('name="dueDate"');
    expect(form).toContain('type="date"');
  });

  it("keeps and persists all four optional assignment fields", () => {
    const actions = read("app/(workspace)/claims/actions.ts");

    expect(actions).toContain("resolveMatterAssignments");
    for (const field of [
      "priority",
      "ownerUserId",
      "hoHandlerUserId",
      "dueDate",
    ]) {
      expect(actions).toContain(`"${field}"`);
    }
    expect(actions).toMatch(/priority:\s*assignments\.priority/);
    expect(actions).toMatch(/ownerUserId:\s*assignments\.ownerUserId/);
    expect(actions).toMatch(/hoHandlerUserId:\s*assignments\.hoHandlerUserId/);
    expect(actions).toMatch(/dueDate:\s*assignments\.dueDate/);
  });

  it("selects and renders the matter priority in the summary", () => {
    const matters = read("lib/matters.ts");
    const detail = read("app/(workspace)/claims/[id]/page.tsx");

    expect(matters).toMatch(/getMatterDetail[\s\S]*?priority: true/);
    expect(detail).toMatch(/\["Priority", matter\.priority \?\? "—"\]/);
  });
});
