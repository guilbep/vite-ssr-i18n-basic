import { readdirSync, statSync } from "fs";
import { extname, join, relative, sep } from "path";

// Files under `dir`, at any depth, with one of the given extensions (null for
// any): sorted
// paths relative to `dir`, with forward slashes. Dotfiles, and anything in a
// dot folder, are left out. A missing directory has no files.
export function listFiles(dir, extensions, { ignoreCase = false } = {}) {
  let entries;
  try {
    entries = readdirSync(dir, { recursive: true, withFileTypes: true });
  } catch (err) {
    if (err.code === "ENOENT") return [];
    throw err;
  }
  const files = [];
  for (const entry of entries) {
    const ext = extname(entry.name);
    if (extensions && !extensions.includes(ignoreCase ? ext.toLowerCase() : ext)) continue;
    const path = join(entry.parentPath, entry.name);
    // Follows a link to a file; a dangling one is not a file
    const isFile =
      entry.isFile() ||
      (entry.isSymbolicLink() && statSync(path, { throwIfNoEntry: false })?.isFile());
    const rel = relative(dir, path).replaceAll(sep, "/");
    if (isFile && !/(^|\/)\./.test(rel)) files.push(rel);
  }
  return files.sort();
}
