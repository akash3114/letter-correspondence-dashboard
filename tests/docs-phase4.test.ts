import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const source = (relative: string) =>
  readFileSync(
    fileURLToPath(new URL(`../${relative}`, import.meta.url)),
    "utf8",
  );

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();
const plain = (text: string) => oneLine(text).replace(/[`*]/g, "");

const files = {
  readme: "README.md",
  runbook: "docs/operator-runbook.md",
  hardening: "docs/hardening.md",
  guides: "docs/user-guides.md",
  gaps: "docs/dependency-gaps.md",
  workflow: "docs/workflow-and-audit.md",
  implementation: "implementation.md",
  report: "docs/phase-4-report.md",
} as const;

function allDocs(): string {
  return Object.values(files)
    .map((file) => source(file))
    .join("\n");
}

describe("Phase 4 documentation", () => {
  it("removes stale enforcement, upload and storage claims", () => {
    const text = oneLine(allDocs());

    for (const stale of [
      "Claim and letter creation are temporarily unavailable",
      "enforcement belongs to the later document",
      "priority` is nullable free text",
      "storage mount health check is deferred",
      "procedure pending Task 13",
      "Server Action body capped at **26 MB**",
      "per-file 20 MB, total 25 MB",
      "If clamd is down, the local signature fallback is used",
      "the three history tables",
      "uploads use Server Actions",
    ]) {
      expect(text).not.toContain(stale);
    }

    expect(text).not.toMatch(/50 MiB[^.]*not enforced/i);
    expect(text).not.toMatch(/\b20 MiB\b/i);
    expect(text).not.toMatch(/\b25 MiB\b/i);
    expect(text).not.toMatch(
      /uploads? (?:are|is) unavailable until malware scanning/i,
    );
  });

  it("documents the streaming upload routes and the proxy exclusion", () => {
    const runbook = plain(source(files.runbook));
    const hardening = plain(source(files.hardening));

    expect(runbook).toContain("/api/uploads/claims");
    expect(runbook).toContain("/api/uploads/claims/[id]/letters");
    expect(runbook).toContain("matcher");
    expect(runbook).toContain("api/uploads");
    expect(runbook).toContain("proxy");
    expect(hardening).toContain("streaming");
    expect(hardening).toContain("Legacy compatibility Server Actions");
    expect(runbook).toContain("production override");
    expect(runbook).toContain("SKIP_DB_MIGRATIONS");
    expect(runbook).toContain("MIGRATION_DATABASE_URL");
  });

  it("documents the runtime allowlist, file count and exact size boundaries", () => {
    const runbook = plain(source(files.runbook));
    const text = plain(allDocs());

    expect(runbook).toContain("allowedFileExtensions");
    expect(runbook).toContain("50 MiB (52,428,800 bytes)");
    expect(runbook).toMatch(/exactly 50 MiB/i);
    expect(runbook).toContain("10 files");
    expect(runbook).toContain("11th file");
    expect(runbook).toContain("500 MiB (524,288,000 bytes)");
    expect(runbook).toMatch(/exactly 500 MiB/i);

    for (const extension of [
      "pdf",
      "doc",
      "docx",
      "xls",
      "xlsx",
      "jpg",
      "jpeg",
      "png",
      "msg",
      "eml",
    ]) {
      expect(text).toContain(extension);
    }
  });

  it("documents production ClamAV fail-closed behavior", () => {
    const runbook = plain(source(files.runbook));
    const hardening = plain(source(files.hardening));

    expect(runbook).toContain("Outside development and test");
    expect(runbook).toContain("CLAMAV_HOST");
    expect(runbook).toContain("fails closed");
    expect(runbook).toContain("EICAR");
    expect(hardening).toContain("development and test only");
    expect(hardening).toContain("upload is rejected");
  });

  it("applies the future-date policy only to letter and received/sent dates", () => {
    const runbook = plain(source(files.runbook));

    expect(runbook).toContain("letterDate");
    expect(runbook).toContain("receivedSentDate");
    expect(runbook).toContain("dueDate is excluded");
    expect(runbook).toContain("futureDateWarnings");
    expect(runbook).toContain("warn");
    expect(runbook).toContain("block");
  });

  it("documents local quarantine outside the document store", () => {
    const runbook = plain(source(files.runbook));

    expect(runbook).toContain("QUARANTINE_ROOT");
    expect(runbook).toContain("outside DOCUMENTS_ROOT");
    expect(runbook).toContain("LOCAL");
    expect(runbook).toContain("never downloadable");
    expect(runbook).toContain("not migrated");
  });

  it("documents the Graph hierarchy and site-scoped write permission", () => {
    const runbook = plain(source(files.runbook));
    const hardening = plain(source(files.hardening));

    expect(runbook).toContain(
      "<Entity.code>/<Project.code>/Claims/<Matter.id>/documents/<file>",
    );
    for (const file of [
      files.readme,
      files.runbook,
      files.hardening,
      files.implementation,
      files.report,
    ]) {
      expect(plain(source(file))).toContain(
        "<Entity.code>/<Project.code>/Claims/<Matter.id>/documents/<file>",
      );
    }
    expect(plain(allDocs())).not.toContain(
      "SPV/<Project.code>/Claims/<Matter.id>/documents/<file>",
    );
    expect(runbook).toContain("Sites.Selected");
    expect(runbook).toContain("read/write");
    expect(runbook).toContain("secret manager");
    expect(hardening).toContain("Sites.Selected");
    expect(hardening).toContain("partially configured");
    expect(hardening).toContain("fails closed");
  });

  it("keeps credential files out of the app and the standalone artifact", () => {
    const runbook = plain(source(files.runbook));

    expect(runbook).toContain("sharepoint_creds.md");
    expect(runbook).toMatch(/application code never reads/i);
    expect(runbook).toMatch(/local development smoke/i);
    expect(runbook).toContain("isolated live test");
    expect(runbook).toContain(".env.production.local");
    expect(runbook).toContain("multi-suffix");
    expect(runbook).toContain(".env.example");
    expect(runbook).toContain("clean-standalone-secrets.mjs");
    expect(runbook).toContain(".next/standalone");
    expect(runbook).toContain("postbuild");
    expect(runbook).toMatch(/never commit/i);
  });

  it("documents Graph spike, smoke, migration and revert commands", () => {
    const runbook = source(files.runbook);

    expect(runbook).toContain("npm run graph:spike");
    expect(runbook).toContain("npm run graph:smoke");
    expect(runbook).toContain(
      "npm run documents:migrate -- --dry-run --manifest ./backups/documents.json",
    );
    expect(runbook).toContain(
      "npm run documents:migrate -- --execute --manifest ./backups/documents.json",
    );
    expect(runbook).toContain(
      "npm run documents:revert -- --dry-run --manifest ./backups/documents.json",
    );
    expect(runbook).toContain(
      "npm run documents:revert -- --execute --manifest ./backups/documents.json",
    );

    const text = plain(runbook);
    expect(text).toContain("dry run");
    expect(text).toContain("manifest");
    expect(text).toContain("never deletes local originals");
    expect(text).toContain("CLEAN");
  });

  it("documents the explicit export truncation contract", () => {
    const runbook = plain(source(files.runbook));

    expect(runbook).toContain("500,000");
    expect(runbook).toContain("X-Export-Truncated");
    expect(runbook).toContain("explicit");
  });

  it("documents canonical filters, FY fallback and financial formulas", () => {
    const text = plain(allDocs());

    expect(text).toContain("df_");
    expect(text).toContain("statusCategory");
    expect(text).toContain("approvedOnly");
    expect(text).toContain("settledOnly");
    expect(text).toContain("financialYear");
    expect(text).toContain("dateField");
    expect(text).toContain("latest correspondence letter date");
    expect(text).toContain("createdAt");
    expect(text).toContain("1 April");
    expect(text).toContain("31 March");
    expect(text).toContain("approvedAmount - settledAmount");
    expect(text).toContain("currentClaimedAmount - settledAmount");
    expect(text).toContain("Balance claim");
  });

  it("documents migration preconditions, rollback and secret boundaries", () => {
    const text = plain(source(files.runbook));

    expect(text).toContain("20261206090000_phase4_documents_financials");
    expect(text).toContain("P3012");
    expect(text).toContain("only accepts failed migrations");
    expect(text).toContain("NOT VALID");
    expect(text).toContain("priority");
    expect(text).toContain("initialClaimedAmount");
    expect(text).toContain("letters_app");
    expect(text).toContain("migration owner");
    expect(text).toContain("verified backup");
    expect(text).toContain("SHAREPOINT");
  });

  it("contains no credential values, Graph URLs or object IDs", () => {
    const text = allDocs();

    expect(text).not.toMatch(
      /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i,
    );
    expect(text).not.toMatch(
      /https:\/\/graph\.microsoft\.com\/v1\.0\/drives\/[A-Za-z0-9_-]{6,}/,
    );
    expect(text).not.toMatch(/GRAPH_CLIENT_SECRET\s*[:=]\s*['"]?[A-Za-z0-9]/);
  });

  it("records the Phase 4 report and its validation evidence", () => {
    const report = source(files.report);
    const text = plain(report);

    expect(text).toContain("Phase 4");
    expect(text).toContain("Status");
    expect(text).toContain("No production writes");
    expect(text).toContain("Deployment status");
    expect(report).toContain("npm test");
    expect(report).toContain("npm run lint");
    expect(report).toContain("npm run typecheck");
    expect(report).toContain("npm run format:check");
  });

  it("records the Phase 4 status and evidence in implementation.md", () => {
    const text = plain(source(files.implementation));

    expect(text).toContain("Phase 4 close-out status");
    expect(text).toContain("Verified at runtime");
    expect(text).toContain("isolated loopback test database");
    expect(text).toContain("docs/phase-4-report.md");
  });
});
