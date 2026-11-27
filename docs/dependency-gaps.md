# Dependency gaps

## Blocker (exact statement)

`techstack.md` names **Recharts** (charts) and **ExcelJS** (Excel export), but
neither `recharts` nor `exceljs` is present in `package.json` or `node_modules`.
The related package **`xlsx` is also absent**. Under the Phase 5 constraints the
manifests and lockfile (`package.json`, `package-lock.json`) were **NOT changed**:
no dependencies were installed, removed or upgraded, and the pre-existing
modified `package-lock.json` was preserved exactly.

## Delivered dependency-free fallbacks

- **Charts:** dashboard visuals are drawn with CSS/SVG directly (e.g. bar/donut
  and trend marks in `app/(workspace)/dashboard/page.tsx`), with drill-down
  links to the filtered register. No chart library is required.
- **Exports:** `lib/export/xlsx.ts` writes a minimal SpreadsheetML (OOXML) workbook
  using a ZIP container built with Node's built-in `node:zlib` (`deflateRawSync`);
  `lib/export/csv.ts` provides a CSV fallback. Both use only built-in modules and
  produce the 13 register headers plus optional columns, with crore display and
  raw INR values.

These fallbacks are intentionally minimal: no third-party parsing/formatting,
chart interactivity, or advanced Excel features (styles, rich sheets, formulas)
are provided.

## What adopting the named libraries later requires

1. A dependency-owner change to `package.json` and `package-lock.json`
   (`npm install recharts exceljs`, optionally `xlsx`), with a reviewed lockfile
   diff and `npm audit --omit=dev` review.
2. Replacing the SVG chart rendering with Recharts components while preserving
   the same drill-down URLs and accessibility/SSR behaviour.
3. Replacing the ZIP/OOXML writer with ExcelJS while preserving the exact column
   set, INR/crore formatting, download headers and export audit event.
4. Re-running typecheck, unit/integration/E2E tests and a clean container build.
5. Updating `techstack.md` and this note to reflect the installed versions.
