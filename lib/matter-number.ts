/** Matter numbers look like `<PROJECTCODE>-<YYYY>-<seq>`, e.g. `NWPPL-P1-2026-007`. */
export function matterNumberPrefix(projectCode: string, year: number): string {
  return `${projectCode.trim().toUpperCase()}-${year}-`;
}

export function formatMatterNumber(
  projectCode: string,
  year: number,
  sequence: number,
): string {
  return `${matterNumberPrefix(projectCode, year)}${String(sequence).padStart(3, "0")}`;
}

/** Next sequence after the highest one already used with this prefix. */
export function nextMatterSequence(
  prefix: string,
  existingNumbers: readonly string[],
): number {
  let highest = 0;

  for (const number of existingNumbers) {
    if (!number.startsWith(prefix)) {
      continue;
    }

    const suffix = number.slice(prefix.length);
    if (/^\d+$/.test(suffix)) {
      highest = Math.max(highest, Number(suffix));
    }
  }

  return highest + 1;
}
