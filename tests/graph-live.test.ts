import { existsSync } from "node:fs";
import path from "node:path";

import { describe, expect, test } from "vitest";

import {
  loadDevelopmentGraphConfig,
  runDevelopmentGraphSmoke,
} from "@/scripts/graph-smoke";

const CREDENTIAL_FILE = path.resolve(process.cwd(), "sharepoint_creds.md");

/**
 * This suite is intentionally isolated in the `live` Vitest project and is
 * never part of `npm test`. It reads the approved local development values at
 * runtime and never prints IDs, URLs, tokens or secrets; only sanitized
 * statuses, sizes and hashes are asserted. Without the local credential file
 * the live test is skipped, never faked or passed from mocks.
 */
describe.skipIf(!existsSync(CREDENTIAL_FILE))(
  "live development SharePoint smoke",
  () => {
    test("spike, upload, read back, download, compare and clean up", async () => {
      const config = loadDevelopmentGraphConfig();
      const result = await runDevelopmentGraphSmoke(config);

      expect(result.cleanupAttempted).toBe(true);
      expect(result.readOnlySpike.authenticated).toBe(true);
      expect(result.readOnlySpike.tokenStatus).toBe(200);
      expect(result.readOnlySpike.siteStatus).toBe(200);
      expect(result.readOnlySpike.driveStatus).toBe(200);
      expect(result.healthy).toBe(true);
      expect(result.uploadStatus).toBe("uploaded");
      expect(result.sizeBytes).toBeGreaterThan(0);
      expect(result.localSha256).toMatch(/^[0-9a-f]{64}$/);
      expect(result.readBackSha256).toBe(result.localSha256);
      expect(result.downloadSha256).toBe(result.localSha256);
      expect(result.hashesMatch).toBe(true);
      expect(result.cleanup.itemRemoved).toBe(true);
      expect(result.cleanup.folderRemoved).toBe(true);
      expect(result.cleanup.entityFolderRemoved).toBe(true);
      expect(result.ok).toBe(true);
      expect(result.error).toBeNull();

      const serialized = JSON.stringify(result);
      expect(serialized).not.toContain("http");
      expect(serialized).not.toContain("sharepoint");
      expect(serialized).not.toContain("graph.microsoft");
      expect(serialized).not.toContain("clientSecret");
    }, 180_000);
  },
);
