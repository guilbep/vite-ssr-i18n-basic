// cache.js: results kept between builds, in Vite's cache directory. Every key
// is a hash of all that went into the result, so an entry is never outdated,
// only unused; and deleting the directory is always safe.
import { hash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export const contentKey = (content) => hash("sha256", content);

// Written aside, then renamed: an interrupted build leaves no partial file
export function writeCacheFile(file, content) {
  mkdirSync(dirname(file), { recursive: true });
  const partial = `${file}.${process.pid}.partial`;
  writeFileSync(partial, content);
  renameSync(partial, file);
}

// Strings by key, in one JSON file. Saving keeps the entries used since
// loading, so the file does not grow with every edit.
export class TextCache {
  constructor(file, version) {
    this.file = file;
    this.version = version; // of the code that computes the entries
    this.saved = new Map();
    this.used = new Map();
    try {
      const { version: savedVersion, entries } = JSON.parse(readFileSync(file, "utf8"));
      if (savedVersion === version) this.saved = new Map(entries);
    } catch {
      // First build, or an unreadable file: start again
    }
  }

  get(content, compute) {
    const key = contentKey(content);
    let value = this.used.get(key) ?? this.saved.get(key);
    if (typeof value !== "string") value = compute();
    this.used.set(key, value);
    return value;
  }

  save() {
    const { used, saved } = this;
    if (used.size === saved.size && [...used.keys()].every((key) => saved.has(key))) return;
    writeCacheFile(this.file, JSON.stringify({ version: this.version, entries: [...used] }));
  }
}
