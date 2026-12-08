import { describe, expect, test, vi } from "vitest";

import { CLAIM_TYPES, PARTIES, STATUSES } from "@/prisma/seed/masters";
import masterData from "@/prisma/seed/projects.json";
import {
  HO_ACCOUNT,
  PROJECT_MANAGER_ACCOUNTS,
  STANDARD_PROJECT_CODES,
} from "@/prisma/seed/assignments";
import {
  DEMO_MARKER,
  assertLocalDemoTarget,
  buildDemoPlans,
  demoAmounts,
  demoMatterNumber,
  describeDemoDatabaseTarget,
  indexExistingDemoClaims,
  parseDemoArgs,
  rupeesFromCrore,
} from "@/scripts/seed-demo-claims";

const projects = STANDARD_PROJECT_CODES.map((code) => {
  const project = masterData.projects.find(
    (candidate) => candidate.code === code,
  );
  if (!project) throw new Error(`Missing fixture project ${code}`);
  return { code, name: project.name, entityCode: project.entityCode };
});

describe("demo claim CLI", () => {
  test("is a dry-run unless --execute is supplied", () => {
    expect(parseDemoArgs([])).toEqual({ execute: false, help: false });
    expect(parseDemoArgs(["--execute"])).toEqual({
      execute: true,
      help: false,
    });
    expect(parseDemoArgs(["--help"])).toEqual({ execute: false, help: true });
  });

  test("rejects unknown arguments", () => {
    expect(() => parseDemoArgs(["--allow-production"])).toThrow(
      /unknown argument/i,
    );
  });
});

describe("demo claim target guard", () => {
  test("accepts loopback PostgreSQL targets and safe query parameters", () => {
    for (const host of ["localhost", "127.0.0.1", "127.0.0.9", "[::1]"]) {
      const target = describeDemoDatabaseTarget(
        `postgresql://letters:secret@${host}:5432/letters?schema=public`,
      );
      expect(target.isLocal).toBe(true);
      expect(() => assertLocalDemoTarget(target)).not.toThrow();
    }
  });

  test("refuses query parameters that can redirect the target", () => {
    for (const query of [
      "?host=db.prod.example.com",
      "?HOST=db.prod.example.com",
      "?port=6543",
      "?password=other",
      "?dbname=production",
    ]) {
      expect(() =>
        describeDemoDatabaseTarget(
          `postgresql://letters:secret@localhost:5432/letters${query}`,
        ),
      ).toThrow(/query parameter/i);
    }
  });

  test("refuses a non-local or production-looking target", () => {
    const remote = describeDemoDatabaseTarget(
      "postgresql://letters:secret@db.internal:5432/letters",
    );
    expect(remote.isLocal).toBe(false);
    expect(() => assertLocalDemoTarget(remote)).toThrow(/local/i);

    const production = describeDemoDatabaseTarget(
      "postgresql://letters:secret@localhost:5432/letters_prod",
    );
    expect(production.isProduction).toBe(true);
    expect(() => assertLocalDemoTarget(production)).toThrow(/production/i);
  });

  test("rejects 127-prefixed DNS names that are not loopback literals", () => {
    for (const host of [
      "127.db.internal",
      "127.0.0.1.nip.io",
      "127.999.999.999",
    ]) {
      const target = describeDemoDatabaseTarget(
        `postgresql://letters:secret@${host}:5432/letters`,
      );
      expect(target.isLocal).toBe(false);
      expect(() => assertLocalDemoTarget(target)).toThrow(/local/i);
    }
  });

  test("refuses a localhost target when NODE_ENV is production", () => {
    vi.stubEnv("NODE_ENV", "production");
    try {
      const target = describeDemoDatabaseTarget(
        "postgresql://letters:secret@localhost:5432/letters",
      );
      expect(target.isProduction).toBe(true);
      expect(() => assertLocalDemoTarget(target)).toThrow(/production/i);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  test("rejects non-PostgreSQL URLs", () => {
    expect(() =>
      describeDemoDatabaseTarget("mysql://letters:secret@localhost/letters"),
    ).toThrow(/postgresql/i);
  });
});

describe("demo claim plans", () => {
  const plans = buildDemoPlans(projects);

  test("creates exactly one plan for each of the 28 standard projects", () => {
    expect(plans).toHaveLength(28);
    expect(new Set(plans.map((plan) => plan.projectCode)).size).toBe(28);
    expect([...plans.map((plan) => plan.projectCode)].sort()).toEqual(
      [...STANDARD_PROJECT_CODES].sort(),
    );
  });

  test("uses each project's assigned Project Manager as owner", () => {
    for (const plan of plans) {
      const account = PROJECT_MANAGER_ACCOUNTS.find((candidate) =>
        candidate.projectCodes.includes(plan.projectCode),
      );
      expect(account, plan.projectCode).toBeDefined();
      expect(plan.ownerUsername).toBe(account!.username);
    }
    expect(HO_ACCOUNT.username).toBe("laxmikhilnani.os");
  });

  test("only uses standard statuses, claim types and parties", () => {
    const statuses = new Map<string, { category: string }>(
      STATUSES.map((status) => [status.name, status]),
    );
    const claimTypeCodes = new Set<string>(
      CLAIM_TYPES.map((type) => type.code),
    );
    const partyNames = new Set<string>(PARTIES.map((party) => party.name));

    for (const plan of plans) {
      expect(statuses.get(plan.statusName)?.category).toBe(plan.statusCategory);
      expect(claimTypeCodes.has(plan.claimTypeCode)).toBe(true);
      expect(partyNames.has(plan.raisedBy)).toBe(true);
      expect(partyNames.has(plan.raisedAgainst)).toBe(true);
      expect(plan.raisedBy).not.toBe(plan.raisedAgainst);
    }
  });

  test("varies statuses, types, priorities, amounts and dates", () => {
    expect(
      new Set(plans.map((plan) => plan.statusName)).size,
    ).toBeGreaterThanOrEqual(8);
    expect(new Set(plans.map((plan) => plan.statusCategory)).size).toBe(2);
    expect(
      [...new Set(plans.map((plan) => plan.claimTypeCode))].sort(),
    ).toEqual([...CLAIM_TYPES.map((type) => type.code)].sort());
    expect([...new Set(plans.map((plan) => plan.priority))].sort()).toEqual([
      "Critical",
      "High",
      "Low",
      "Medium",
    ]);
    expect(new Set(plans.map((plan) => plan.claimedCrore)).size).toBe(28);
    expect(
      new Set(plans.map((plan) => plan.ageingDays)).size,
    ).toBeGreaterThanOrEqual(20);
    expect(
      new Set(plans.map((plan) => plan.dueAfterDays)).size,
    ).toBeGreaterThan(5);
    expect(new Set(plans.map((plan) => plan.dueAfterDays)).has(null)).toBe(
      true,
    );
  });

  test("keeps closedAt only on CLOSED statuses and marks every claim as demo data", () => {
    for (const plan of plans) {
      expect(Boolean(plan.closedOffsetDays)).toBe(
        plan.statusCategory === "CLOSED",
      );
      expect(plan.subject.startsWith("[DEMO] ")).toBe(true);
      expect(plan.remarks).toContain(DEMO_MARKER);
    }
  });

  test("keeps every amount invariant valid", () => {
    for (const plan of plans) {
      const amounts = demoAmounts(plan);
      expect(amounts.approved <= amounts.claimed).toBe(true);
      expect(amounts.settled <= amounts.approved).toBe(true);
      expect(amounts.approved + amounts.rejected <= amounts.claimed).toBe(true);
      expect(amounts.rejected >= 0n).toBe(true);
      if (plan.statusName === "Rejected/Closed") {
        expect(amounts.rejected > 0n).toBe(true);
      }
    }
  });

  test("formats unique sequential matter numbers for the project year", () => {
    for (const plan of plans) {
      expect(demoMatterNumber(plan, [], 2026)).toBe(
        `${plan.projectCode}-2026-001`,
      );
    }

    const first = plans[0];
    expect(
      demoMatterNumber(
        first,
        [`${first.projectCode}-2026-001`, `${first.projectCode}-2026-007`],
        2026,
      ),
    ).toBe(`${first.projectCode}-2026-008`);
  });
});

describe("existing demo claim indexing", () => {
  const projectIds = ["project-a", "project-b"];
  const valid = {
    id: "matter-a",
    projectId: "project-a",
    number: "AB-2026-001",
    subject: "[DEMO] Additional drainage",
    remarks: `${DEMO_MARKER} - demo`,
  };

  test("indexes one fully marked claim per standard project", () => {
    const indexed = indexExistingDemoClaims([valid], projectIds);
    expect(indexed.get("project-a")).toEqual({
      id: "matter-a",
      number: "AB-2026-001",
    });
  });

  test("refuses half-marked or duplicate demo claims", () => {
    expect(() =>
      indexExistingDemoClaims(
        [{ ...valid, remarks: "edited remarks" }],
        projectIds,
      ),
    ).toThrow(/only one demo marker/i);

    expect(() =>
      indexExistingDemoClaims(
        [valid, { ...valid, id: "matter-a-2", number: "AB-2026-002" }],
        projectIds,
      ),
    ).toThrow(/more than one/i);
  });

  test("ignores demo-looking rows outside the standard projects", () => {
    const indexed = indexExistingDemoClaims(
      [{ ...valid, projectId: "extra-project", id: "extra" }],
      projectIds,
    );
    expect(indexed.size).toBe(0);
  });
});

test("converts crore to whole rupees", () => {
  expect(rupeesFromCrore(1.5)).toBe(15_000_000n);
  expect(rupeesFromCrore(0.75)).toBe(7_500_000n);
});
