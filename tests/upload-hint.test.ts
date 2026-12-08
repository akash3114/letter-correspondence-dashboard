import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LetterFilesField } from "@/components/matters/letter-fields";
import { createUploadPolicy } from "@/lib/uploads/policy";

const source = (relative: string) =>
  readFileSync(new URL(`../${relative}`, import.meta.url), "utf8");

const visibleText = (markup: string) =>
  markup
    .replace(/<!-- -->/g, "")
    .replace(/\s+/g, " ")
    .trim();

describe("upload hint", () => {
  it("renders the runtime upload ceiling and allowlist instead of static defaults", () => {
    const policy = createUploadPolicy({
      maxFileSizeBytes: 50 * 1024 * 1024,
      allowedFileExtensions: ["pdf", "png"],
      futureDatePolicy: "warn",
    });

    const markup = renderToStaticMarkup(
      createElement(LetterFilesField, { name: "files.0", policy }),
    );
    const text = visibleText(markup);

    expect(text).toContain("Up to 10 files, 50 MB each (.pdf .png).");
    expect(markup).toContain('accept=".pdf,.png"');
    expect(text).not.toContain("20 MB");
  });

  it("renders the file count and ceiling supplied by the policy", () => {
    const policy = {
      maxFileSizeBytes: 7 * 1024 * 1024,
      maxFilesPerLetter: 3,
      maxTotalBytes: 21 * 1024 * 1024,
      allowedExtensions: [".pdf", ".png"],
      futureDatePolicy: "warn" as const,
    };

    const text = visibleText(
      renderToStaticMarkup(
        createElement(LetterFilesField, { name: "files", policy }),
      ),
    );

    expect(text).toContain("Up to 3 files, 7 MB each (.pdf .png).");
  });

  it("resolves the runtime policy on both pages that render the upload form", () => {
    for (const page of [
      "app/(workspace)/claims/new/page.tsx",
      "app/(workspace)/claims/[id]/letters/new/page.tsx",
    ]) {
      const text = source(page);

      expect(text).toContain("getUploadPolicy()");
      expect(text).toContain("uploadPolicy={uploadPolicy}");
    }

    expect(source("components/matters/new-matter-form.tsx")).toMatch(
      /<LetterFilesField[\s\S]*?policy=\{uploadPolicy\}/,
    );
    expect(source("components/matters/add-letter-form.tsx")).toMatch(
      /<LetterFilesField[\s\S]*?policy=\{uploadPolicy\}/,
    );
  });
});
