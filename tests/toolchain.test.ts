import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (relative: string) =>
  readFileSync(new URL(`../${relative}`, import.meta.url), "utf8").replaceAll(
    "\r\n",
    "\n",
  );

type PackageJson = {
  scripts?: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  overrides?: Record<string, string>;
  engines?: Record<string, string>;
};

const packageJson = JSON.parse(read("package.json")) as PackageJson;
const lockfile = JSON.parse(read("package-lock.json")) as {
  packages?: Record<string, { version?: string }>;
};

const declaredVersion = (name: string) =>
  packageJson.dependencies?.[name] ?? packageJson.devDependencies?.[name];

describe("Task 1 toolchain alignment", () => {
  it("pins the Prisma 7 packages exactly", () => {
    expect(packageJson.devDependencies?.prisma).toBe("7.10.1");
    expect(declaredVersion("@prisma/prisma7")).toBe("7.10.1");
    expect(declaredVersion("@prisma/client")).toBe("7.10.1");
    expect(declaredVersion("@prisma/adapter-pg")).toBe("7.10.1");
  });

  it("pins Better Auth and its Prisma adapter exactly", () => {
    expect(declaredVersion("better-auth")).toBe("1.7.29");
    expect(declaredVersion("@better-auth/prisma-adapter")).toBe("1.7.29");
  });

  it("pins cross-spawn and the Node 24 runtime range", () => {
    expect(packageJson.overrides?.["cross-spawn"]).toBe("7.1.2");
    expect(packageJson.engines?.node).toBe(">=24.11 <25");
  });

  it("records Node 24 in .nvmrc, Dockerfile and CI", () => {
    expect(read(".nvmrc").trim()).toBe("24");
    expect(read("Dockerfile")).toContain("ARG NODE_VERSION=24");

    const ci = read(".github/workflows/ci.yml");
    expect(ci).toContain("node-version: 24");
    expect(ci).not.toContain("--legacy-peer-deps");
  });

  it("removes the Prisma 8 RC default path", () => {
    expect(existsSync(new URL("../prisma.config.ts", import.meta.url))).toBe(
      false,
    );
    expect(existsSync(new URL("../prisma7.config.ts", import.meta.url))).toBe(
      true,
    );

    expect(packageJson.dependencies?.["@prisma/orm-postgres"]).toBeUndefined();
    expect(
      packageJson.devDependencies?.["@prisma/orm-postgres"],
    ).toBeUndefined();
    expect(packageJson.dependencies?.["temporal-polyfill"]).toBeUndefined();
    expect(packageJson.devDependencies?.["temporal-polyfill"]).toBeUndefined();
    expect(packageJson.scripts?.["db:contract"]).toBeUndefined();
    expect(read("package.json")).not.toContain("prisma.config.ts");

    expect(read("tsconfig.json")).not.toContain("generated/prisma8");
    expect(read("eslint.config.mjs")).not.toContain("generated/prisma8");
    expect(read("Dockerfile")).not.toContain("prisma.config.ts");
  });

  it("installs Prisma 7.10.1 and cross-spawn 7.1.2 in the lockfile", () => {
    expect(lockfile.packages?.["node_modules/prisma"]?.version).toBe("7.10.1");
    expect(lockfile.packages?.["node_modules/cross-spawn"]?.version).toBe(
      "7.1.2",
    );
  });

  it("runs every prisma7 CI command against prisma7.config.ts", () => {
    const ci = read(".github/workflows/ci.yml");
    const prisma7Commands = ci
      .split("\n")
      .filter((line) => line.includes("prisma7 "));

    expect(prisma7Commands.length).toBeGreaterThan(0);
    for (const command of prisma7Commands) {
      expect(command).toContain("--config prisma7.config.ts");
    }
  });
});
