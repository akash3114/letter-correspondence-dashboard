/** Makes one folder/file name safe for the documents tree (no separators, no traversal). */
export function sanitizePathSegment(value: string): string {
  const cleaned = value
    .normalize("NFKC")
    .replace(/[^A-Za-z0-9._-]+/g, "_")
    .replace(/^[._]+/, "")
    .replace(/\.{2,}/g, "_")
    .slice(0, 150);

  return cleaned || "file";
}
