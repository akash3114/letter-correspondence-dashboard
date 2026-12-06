import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

const MATTER_ID = "11111111-1111-4111-8111-111111111111";
const FROM_PARTY_ID = "22222222-2222-4222-8222-222222222222";
const TO_PARTY_ID = "33333333-3333-4333-8333-333333333333";

const mocks = vi.hoisted(() => ({
  scopeWhere: vi.fn(),
  matterFindFirst: vi.fn(),
  correspondenceFindMany: vi.fn(),
  correspondenceCount: vi.fn(),
}));

vi.mock("@/lib/authz", () => ({
  canAny: vi.fn(),
  claimTypeScopeWhere: vi.fn(),
  mergeEffectiveAccess: vi.fn(),
  projectScopeWhere: vi.fn(),
  scopeWhere: mocks.scopeWhere,
}));

vi.mock("@/lib/db", () => ({
  db: {
    matter: { findFirst: mocks.matterFindFirst },
    correspondence: {
      findMany: mocks.correspondenceFindMany,
      count: mocks.correspondenceCount,
    },
  },
}));

import {
  correspondenceFilterParams,
  correspondenceOrderBy,
  correspondenceWhere,
  DEFAULT_CORRESPONDENCE_FILTERS,
  parseCorrespondenceFilters,
  type CorrespondenceFilters,
} from "@/lib/correspondence-filters";
import { listMatterCorrespondence } from "@/lib/matters";

const user = { id: "viewer" } as never;
const scope = { projectId: "scoped-project" };

function filters(
  patch: Partial<CorrespondenceFilters> = {},
): CorrespondenceFilters {
  return { ...DEFAULT_CORRESPONDENCE_FILTERS, ...patch };
}

describe("parseCorrespondenceFilters", () => {
  it("reads only cf_* keys, normalises values and dedupes repeats", () => {
    const parsed = parseCorrespondenceFilters({
      cf_q: ["  road  ", "road", "bridge"],
      cf_direction: "incoming",
      cf_fromPartyId: [` ${FROM_PARTY_ID} `, FROM_PARTY_ID],
      cf_toPartyId: "   ",
      cf_dateFrom: "2026-02-30",
      cf_dateTo: "2026-03-01",
      cf_sort: "statedAmount",
      cf_dir: "DESC",
      q: "ignored",
      sort: "referenceNo",
    });

    expect(parsed).toEqual({
      q: "road",
      direction: "INCOMING",
      fromPartyId: FROM_PARTY_ID,
      toPartyId: "",
      dateFrom: "",
      dateTo: "2026-03-01",
      sort: "statedAmount",
      dir: "desc",
    });
  });

  it("falls back to safe defaults for invalid values and caps free text", () => {
    const parsed = parseCorrespondenceFilters({
      cf_q: "x".repeat(250),
      cf_direction: "sideways",
      cf_dateFrom: "not-a-date",
      cf_dateTo: "2026-13-40",
      cf_sort: "nonsense",
      cf_dir: "sideways",
    });

    expect(parsed.q).toHaveLength(200);
    expect(parsed.direction).toBe("");
    expect(parsed.dateFrom).toBe("");
    expect(parsed.dateTo).toBe("");
    expect(parsed.sort).toBe("letterDate");
    expect(parsed.dir).toBe("asc");
  });

  it("serializes the applied filters back into cf_* query keys", () => {
    const params = correspondenceFilterParams(
      filters({
        q: "road",
        direction: "OUTGOING",
        fromPartyId: FROM_PARTY_ID,
        toPartyId: TO_PARTY_ID,
        dateFrom: "2026-01-01",
        dateTo: "2026-03-31",
        sort: "referenceNo",
        dir: "desc",
      }),
    );

    expect(Object.fromEntries(params)).toEqual({
      cf_q: "road",
      cf_direction: "OUTGOING",
      cf_fromPartyId: FROM_PARTY_ID,
      cf_toPartyId: TO_PARTY_ID,
      cf_dateFrom: "2026-01-01",
      cf_dateTo: "2026-03-31",
      cf_sort: "referenceNo",
      cf_dir: "desc",
    });
  });
});

describe("correspondenceWhere", () => {
  it("searches reference, subject, summary and remarks case-insensitively", () => {
    const where = correspondenceWhere(filters({ q: "  service road  " }));

    expect(where).toEqual({
      AND: [
        {
          OR: [
            { referenceNo: { contains: "service road", mode: "insensitive" } },
            { subject: { contains: "service road", mode: "insensitive" } },
            { summary: { contains: "service road", mode: "insensitive" } },
            { remarks: { contains: "service road", mode: "insensitive" } },
          ],
        },
      ],
    });
  });

  it("combines direction, party and inclusive date filters", () => {
    const where = correspondenceWhere(
      filters({
        direction: "INCOMING",
        fromPartyId: FROM_PARTY_ID,
        toPartyId: TO_PARTY_ID,
        dateFrom: "2026-01-01",
        dateTo: "2026-03-31",
      }),
    );

    expect(where).toEqual({
      AND: [
        { direction: "INCOMING" },
        { fromPartyId: FROM_PARTY_ID },
        { toPartyId: TO_PARTY_ID },
        {
          letterDate: {
            gte: new Date("2026-01-01T00:00:00.000Z"),
            lte: new Date("2026-03-31T23:59:59.999Z"),
          },
        },
      ],
    });
  });

  it("returns no constraints for the default filter state", () => {
    expect(correspondenceWhere(filters())).toEqual({ AND: [] });
  });
});

describe("correspondenceOrderBy", () => {
  it("orders each supported field in both directions", () => {
    expect(
      correspondenceOrderBy(filters({ sort: "letterDate", dir: "asc" }))[0],
    ).toEqual({ letterDate: "asc" });
    expect(
      correspondenceOrderBy(filters({ sort: "letterDate", dir: "desc" }))[0],
    ).toEqual({ letterDate: "desc" });
    expect(
      correspondenceOrderBy(filters({ sort: "referenceNo", dir: "asc" }))[0],
    ).toEqual({ referenceNo: "asc" });
    expect(
      correspondenceOrderBy(filters({ sort: "referenceNo", dir: "desc" }))[0],
    ).toEqual({ referenceNo: "desc" });
    expect(
      correspondenceOrderBy(filters({ sort: "statedAmount", dir: "asc" }))[0],
    ).toEqual({ statedAmount: "asc" });
    expect(
      correspondenceOrderBy(filters({ sort: "statedAmount", dir: "desc" }))[0],
    ).toEqual({ statedAmount: "desc" });
  });
});

describe("listMatterCorrespondence", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.scopeWhere.mockReturnValue(scope);
    mocks.matterFindFirst.mockResolvedValue({ id: MATTER_ID });
    mocks.correspondenceCount.mockResolvedValue(1);
    mocks.correspondenceFindMany.mockImplementation(
      (args: { select: Record<string, unknown> }) =>
        "referenceNo" in args.select
          ? Promise.resolve([
              {
                id: "letter-1",
                direction: "INCOMING",
                referenceNo: "REF-1",
                letterDate: new Date("2026-01-10T00:00:00.000Z"),
                receivedSentDate: new Date("2026-01-11T00:00:00.000Z"),
                subject: "Road letter",
                summary: "Service road",
                remarks: null,
                statedAmount: 100n,
                fromParty: { id: "party-a", name: "NHAI" },
                toParty: { id: "party-b", name: "SPV" },
              },
            ])
          : Promise.resolve([
              {
                fromParty: { id: "party-a", name: "NHAI" },
                toParty: { id: "party-b", name: "SPV" },
              },
              {
                fromParty: { id: "party-c", name: "Earlier sender" },
                toParty: { id: "party-c", name: "Earlier sender" },
              },
            ]),
    );
  });

  it("re-applies view scope before querying and filters in the database", async () => {
    const applied = filters({
      q: "service road",
      direction: "INCOMING",
      fromPartyId: FROM_PARTY_ID,
      sort: "referenceNo",
      dir: "desc",
    });

    const result = await listMatterCorrespondence(user, MATTER_ID, applied);

    expect(mocks.scopeWhere).toHaveBeenCalledWith(user, "view");
    expect(mocks.matterFindFirst).toHaveBeenCalledWith({
      where: {
        AND: [{ id: MATTER_ID }, scope],
      },
      select: { id: true },
    });

    const rowsCall = mocks.correspondenceFindMany.mock.calls.find(
      ([args]) => "referenceNo" in args.select,
    )?.[0] as {
      where: unknown;
      orderBy: unknown;
      select: Record<string, unknown>;
    };
    const optionsCall = mocks.correspondenceFindMany.mock.calls.find(
      ([args]) => !("referenceNo" in args.select),
    )?.[0] as { where: unknown; select: Record<string, unknown> };

    const rowsWhere = JSON.stringify(rowsCall.where);
    expect(rowsWhere).toContain('"matterId":"' + MATTER_ID + '"');
    expect(rowsWhere).toContain('"projectId":"scoped-project"');
    expect(rowsWhere).toContain('"contains":"service road"');
    expect(rowsWhere).toContain('"direction":"INCOMING"');
    expect(rowsWhere).toContain(`"fromPartyId":"${FROM_PARTY_ID}"`);
    expect(rowsCall.orderBy).toEqual([
      { referenceNo: "desc" },
      { letterDate: "desc" },
      { id: "asc" },
    ]);
    expect(mocks.correspondenceCount).toHaveBeenCalledWith({
      where: rowsCall.where,
    });

    // Options come from every letter in the matter, never from filtered rows.
    expect(JSON.stringify(optionsCall.where)).toBe(
      JSON.stringify({
        AND: [{ matterId: MATTER_ID }, { matter: scope }],
      }),
    );
    expect(JSON.stringify(optionsCall.where)).not.toContain("service road");
    expect(JSON.stringify(optionsCall.where)).not.toContain("direction");
    expect(result).toMatchObject({
      total: 1,
      filters: applied,
      rows: [
        {
          id: "letter-1",
          referenceNo: "REF-1",
          statedAmount: 100n,
        },
      ],
    });
    expect(result.fromParties).toEqual([
      { value: "party-c", label: "Earlier sender" },
      { value: "party-a", label: "NHAI" },
    ]);
    expect(result.toParties).toEqual([
      { value: "party-c", label: "Earlier sender" },
      { value: "party-b", label: "SPV" },
    ]);
    expect(result.options).toEqual({
      fromParties: result.fromParties,
      toParties: result.toParties,
    });
  });

  it("returns an empty result without correspondence queries when the matter is out of scope", async () => {
    mocks.matterFindFirst.mockResolvedValue(null);
    const applied = filters({ q: "road" });

    const result = await listMatterCorrespondence(user, MATTER_ID, applied);

    expect(result).toEqual({
      rows: [],
      total: 0,
      fromParties: [],
      toParties: [],
      options: { fromParties: [], toParties: [] },
      filters: applied,
    });
    expect(mocks.correspondenceFindMany).not.toHaveBeenCalled();
    expect(mocks.correspondenceCount).not.toHaveBeenCalled();
  });

  it("drops malformed party filters before querying UUID columns", async () => {
    const result = await listMatterCorrespondence(
      user,
      MATTER_ID,
      filters({
        q: "road",
        fromPartyId: "not-a-uuid",
        toPartyId: "also-not-a-uuid",
      }),
    );

    const rowsCall = mocks.correspondenceFindMany.mock.calls.find(
      ([args]) => "referenceNo" in args.select,
    )?.[0] as { where: unknown };
    const rowsWhere = JSON.stringify(rowsCall.where);
    expect(rowsWhere).not.toContain("not-a-uuid");
    expect(rowsWhere).not.toContain("also-not-a-uuid");
    expect(result.filters.fromPartyId).toBe("");
    expect(result.filters.toPartyId).toBe("");
  });

  it("returns empty without a database lookup for an invalid matter id", async () => {
    const result = await listMatterCorrespondence(
      user,
      "not-a-uuid",
      filters(),
    );

    expect(result.rows).toEqual([]);
    expect(result.total).toBe(0);
    expect(mocks.scopeWhere).not.toHaveBeenCalled();
    expect(mocks.matterFindFirst).not.toHaveBeenCalled();
  });
});

describe("Documents tab filter controls", () => {
  const componentSource = readFileSync(
    new URL(
      "../components/matters/correspondence-filters.tsx",
      import.meta.url,
    ),
    "utf8",
  );
  const pageSource = readFileSync(
    new URL("../app/(workspace)/claims/[id]/page.tsx", import.meta.url),
    "utf8",
  );

  it("submits a GET form with cf_* names and the correspondence tab", () => {
    expect(componentSource).toContain("action={basePath}");
    expect(componentSource).toContain('method="get"');
    expect(componentSource).toContain('name="tab"');
    expect(componentSource).toContain('value="correspondence"');
    for (const name of [
      "cf_q",
      "cf_direction",
      "cf_fromPartyId",
      "cf_toPartyId",
      "cf_dateFrom",
      "cf_dateTo",
      "cf_sort",
      "cf_dir",
    ]) {
      expect(componentSource).toContain(`name="${name}"`);
    }
  });

  it("keeps timeline and attachments on the complete matter letter set", () => {
    expect(pageSource).toContain("listMatterCorrespondence");
    expect(pageSource).toContain("matter.correspondence.map");
    expect(pageSource).toContain(
      "const correspondence = matter.correspondence",
    );
    expect(pageSource).toContain("correspondence.flatMap");
  });
});
