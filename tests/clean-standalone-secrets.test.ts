import { access, mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { cleanStandaloneSecrets } from "@/scripts/clean-standalone-secrets.mjs";

async function exists(filePath: string): Promise<boolean> {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

let root: string | null = null;

afterEach(async () => {
  if (root) await rm(root, { recursive: true, force: true });
  root = null;
});

describe("cleanStandaloneSecrets", () => {
  it("removes credential copies from the standalone artifact only", async () => {
    root = await mkdtemp(path.join(tmpdir(), "standalone-secrets-"));
    await mkdir(path.join(root, "nested"), { recursive: true });
    const secretFiles = [
      ".env",
      ".env.local",
      ".env.production",
      ".env.production.local",
      ".env.test.local",
      ".env.staging",
      "sharepoint_creds.md",
      "microsoft_graph_creds.md",
      "graph-credentials.md",
      "project_credentials.md",
      "nested/local_creds.md",
      "nested/access.secret",
    ];
    const keptFiles = [
      ".env.example",
      ".env.template",
      "demo_creds.example.md",
      "graph-credentials.example.md",
      "demo.example.secret",
      "nested/keep.txt",
    ];
    for (const file of [...secretFiles, ...keptFiles]) {
      await writeFile(path.join(root, file), "fixture\n", "utf8");
    }

    await cleanStandaloneSecrets(root);

    for (const file of secretFiles) {
      expect(await exists(path.join(root, file)), file).toBe(false);
    }
    for (const file of keptFiles) {
      expect(await exists(path.join(root, file)), file).toBe(true);
    }
  });

  it("does nothing when the standalone artifact does not exist", async () => {
    root = await mkdtemp(path.join(tmpdir(), "standalone-missing-"));
    await expect(
      cleanStandaloneSecrets(path.join(root, "missing")),
    ).resolves.toBeUndefined();
  });
});
