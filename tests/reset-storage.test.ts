import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";

import {
  cleanupStorageManifest,
  collectStorageManifest,
  normalizeManifestPath,
  runStorageCleanup,
  writeStorageManifest,
} from "@/scripts/reset-storage";

let root: string;
let documentsRoot: string;
let stagingRoot: string;
let quarantineRoot: string;

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "letters-reset-storage-"));
  documentsRoot = path.join(root, "documents");
  stagingRoot = path.join(root, "staging");
  quarantineRoot = path.join(root, "quarantine");
  await mkdir(path.join(documentsRoot, "a", "b"), { recursive: true });
  await mkdir(quarantineRoot, { recursive: true });
  await mkdir(path.join(stagingRoot, "nested"), { recursive: true });
  await writeFile(path.join(documentsRoot, ".healthcheck"), "");
  await writeFile(path.join(documentsRoot, "a", "b", "letter.pdf"), "pdf");
  await writeFile(path.join(quarantineRoot, "virus.pdf"), "bad");
  await writeFile(path.join(quarantineRoot, "unknown.bin"), "unknown");
  await writeFile(path.join(stagingRoot, "temp.part"), "staging");
  await writeFile(path.join(stagingRoot, "nested", "other.part"), "staging");
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("manifest path validation", () => {
  test("accepts only relative, non-traversing file paths", () => {
    expect(normalizeManifestPath("a/b.pdf")).toBe("a/b.pdf");
    expect(normalizeManifestPath("a\\b.pdf")).toBe("a/b.pdf");
    expect(normalizeManifestPath(".quarantine/virus.pdf")).toBe(
      ".quarantine/virus.pdf",
    );
  });

  test.each([
    "/etc/passwd",
    "C:\\secret.txt",
    "../outside.txt",
    "a/../../outside.txt",
    ".healthcheck",
    "a/.healthcheck",
    "",
    "a//b.pdf",
    "a/./b.pdf",
  ])("rejects %s", (value) => {
    expect(() => normalizeManifestPath(value)).toThrow();
  });
});

describe("storage manifest", () => {
  test("captures document, staging, known and unknown quarantine paths without deleting", async () => {
    const manifest = await collectStorageManifest({
      documentsRoot,
      stagingRoot,
      quarantineRoot,
      documentPaths: ["a/b/letter.pdf", ".quarantine/virus.pdf"],
    });

    expect(manifest.documents).toEqual([
      ".quarantine/virus.pdf",
      "a/b/letter.pdf",
    ]);
    expect(manifest.staging).toEqual(["nested/other.part", "temp.part"]);
    expect(manifest.quarantineKnown).toEqual([".quarantine/virus.pdf"]);
    expect(manifest.quarantineUnknown).toEqual([".quarantine/unknown.bin"]);
    expect(existsSync(path.join(documentsRoot, "a", "b", "letter.pdf"))).toBe(
      true,
    );
    expect(existsSync(path.join(stagingRoot, "temp.part"))).toBe(true);
  });

  test("refuses an unsafe document path before any cleanup", async () => {
    await expect(
      collectStorageManifest({
        documentsRoot,
        stagingRoot,
        quarantineRoot,
        documentPaths: ["../outside.txt"],
      }),
    ).rejects.toThrow(/unsafe|traversal|escape/i);
  });
});

describe("storage cleanup", () => {
  test("deletes only manifest-listed files, preserves the sentinel and reports unknown quarantine", async () => {
    const manifest = await collectStorageManifest({
      documentsRoot,
      stagingRoot,
      quarantineRoot,
      documentPaths: ["a/b/letter.pdf", ".quarantine/virus.pdf"],
    });

    const result = await cleanupStorageManifest(manifest);

    expect(existsSync(path.join(documentsRoot, "a", "b", "letter.pdf"))).toBe(
      false,
    );
    expect(existsSync(path.join(quarantineRoot, "virus.pdf"))).toBe(false);
    expect(existsSync(path.join(stagingRoot, "temp.part"))).toBe(false);
    expect(existsSync(path.join(stagingRoot, "nested", "other.part"))).toBe(
      false,
    );
    expect(existsSync(path.join(documentsRoot, ".healthcheck"))).toBe(true);
    expect(existsSync(path.join(quarantineRoot, "unknown.bin"))).toBe(true);
    expect(result).toMatchObject({
      deleted: 4,
      missing: 0,
      failures: [],
      unknownQuarantine: [".quarantine/unknown.bin"],
    });

    const second = await cleanupStorageManifest(manifest);
    expect(second.deleted).toBe(0);
    expect(second.missing).toBe(4);
    expect(second.failures).toEqual([]);
  });

  test("refuses a manifest produced for a different storage root", async () => {
    const manifest = await collectStorageManifest({
      documentsRoot,
      stagingRoot,
      quarantineRoot,
      documentPaths: ["a/b/letter.pdf"],
    });
    const otherRoot = path.join(root, "other-documents");
    await mkdir(otherRoot, { recursive: true });
    await writeFile(path.join(otherRoot, "a.pdf"), "safe");

    await expect(
      cleanupStorageManifest(manifest, {
        documentsRoot: otherRoot,
        stagingRoot,
        quarantineRoot,
      }),
    ).rejects.toThrow(/root/i);
    expect(existsSync(path.join(otherRoot, "a.pdf"))).toBe(true);
  });

  test("rejects a tampered traversal path without touching the outside file", async () => {
    const outside = path.join(root, "outside.txt");
    await writeFile(outside, "keep");
    const manifest = await collectStorageManifest({
      documentsRoot,
      stagingRoot,
      quarantineRoot,
      documentPaths: ["a/b/letter.pdf"],
    });
    manifest.documents.push("../outside.txt");

    await expect(cleanupStorageManifest(manifest)).rejects.toThrow();
    expect(existsSync(outside)).toBe(true);
  });
});

describe("storage cleanup command", () => {
  test("dry-run reports but never deletes; --execute deletes manifest files", async () => {
    const manifest = await collectStorageManifest({
      documentsRoot,
      stagingRoot,
      quarantineRoot,
      documentPaths: ["a/b/letter.pdf"],
    });
    const manifestPath = path.join(root, "manifest.json");
    await writeStorageManifest(manifestPath, manifest);

    const dry = await runStorageCleanup(
      [
        "--manifest",
        manifestPath,
        "--documents-root",
        documentsRoot,
        "--staging-root",
        stagingRoot,
        "--quarantine-root",
        quarantineRoot,
      ],
      { log: () => {} },
    );
    expect(dry.executed).toBe(false);
    expect(existsSync(path.join(documentsRoot, "a", "b", "letter.pdf"))).toBe(
      true,
    );

    const executed = await runStorageCleanup(
      [
        "--manifest",
        manifestPath,
        "--documents-root",
        documentsRoot,
        "--staging-root",
        stagingRoot,
        "--quarantine-root",
        quarantineRoot,
        "--execute",
      ],
      { log: () => {} },
    );
    expect(executed.executed).toBe(true);
    expect(existsSync(path.join(documentsRoot, "a", "b", "letter.pdf"))).toBe(
      false,
    );
    expect(existsSync(path.join(documentsRoot, ".healthcheck"))).toBe(true);
  });

  test("reads the manifest JSON and rejects a missing manifest", async () => {
    await expect(
      readFile(path.join(root, "does-not-exist.json"), "utf8"),
    ).rejects.toThrow();
    await expect(
      runStorageCleanup(["--manifest", path.join(root, "missing.json")], {
        log: () => {},
      }),
    ).rejects.toThrow(/manifest/i);
  });
});
