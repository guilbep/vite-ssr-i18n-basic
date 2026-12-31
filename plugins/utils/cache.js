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

// Strings by key, in one JSON file, read when first needed
export class TextCache {
  constructor(file, version) {
    this.file = file;
    this.version = version; // of the code that computes the entries
    this.saved = null;
    this.used = new Map();
  }

  #load() {
    this.saved = new Map();
    try {
      const { version, entries } = JSON.parse(readFileSync(this.file, "utf8"));
      if (version === this.version) this.saved = new Map(entries);
    } catch {
      // First build, or an unreadable file: start again
    }
  }

  has(content) {
    if (!this.saved) this.#load();
    const key = contentKey(content);
    return this.used.has(key) || this.saved.has(key);
  }

  set(content, value) {
    this.used.set(contentKey(content), value);
  }

  get(content, compute) {
    if (!this.saved) this.#load();
    const key = contentKey(content);
    let value = this.used.get(key) ?? this.saved.get(key);
    if (typeof value !== "string") value = compute();
    this.used.set(key, value);
    return value;
  }

  // `all`: whether this build went through all of the site. The entries it did
  // not use are then dropped, so the file does not grow with every edit.
  save({ all }) {
    const { used, saved } = this;
    if (!saved) return;
    const entries = all ? used : new Map([...saved, ...used]);
    if (entries.size === saved.size && [...used.keys()].every((key) => saved.has(key))) return;
    writeCacheFile(this.file, JSON.stringify({ version: this.version, entries: [...entries] }));
  }
}
