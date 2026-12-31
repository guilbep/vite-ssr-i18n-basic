import { readdirSync, statSync } from "fs";
import { extname, join, sep } from "path";

// Files under `dir`, at any depth, with one of the given extensions: sorted
// paths relative to `dir`, with forward slashes. Dotfiles, and anything in a
// dot folder, are left out. A missing directory has no files.
export function listFiles(dir, extensions, { ignoreCase = false } = {}) {
  let entries;
  try {
    entries = readdirSync(dir, { recursive: true });
  } catch (err) {
    if (err.code === "ENOENT") return [];
    throw err;
  }
  return entries
    .filter((rel) => {
      if (rel.split(sep).some((part) => part.startsWith("."))) return false;
      const ext = extname(rel);
      return (
        extensions.includes(ignoreCase ? ext.toLowerCase() : ext) &&
        // Follows a link to a file; a dangling one is not a file
        statSync(join(dir, rel), { throwIfNoEntry: false })?.isFile()
      );
    })
    .map((rel) => rel.replaceAll(sep, "/"))
    .sort();
}
