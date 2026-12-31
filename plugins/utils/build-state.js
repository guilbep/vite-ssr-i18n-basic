// build-state.js: which pages the previous build wrote, and from what, so that
// an incremental build only renders the others.
import { readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { contentKey, writeCacheFile } from "./cache.js";
import { listFiles } from "./files.js";

const require = createRequire(import.meta.url);

// Path, size and time of last change: enough to tell that a file is the same,
// without reading it
const stamp = (path) => {
  const stats = statSync(path, { throwIfNoEntry: false });
  return stats?.isFile() ? `${stats.size} ${stats.mtimeMs}` : undefined;
};

// Key of all that any page may depend on: when it changes, all are rendered.
// `templates` and `files` are lists of [directory, extensions].
export function siteKey({ values, templates, files, paths }) {
  const read = (path) => [path, readFileSync(path, "utf8")];
  return contentKey(
    JSON.stringify([
      values,
      [
        fileURLToPath(new URL("../../package.json", import.meta.url)), // our version
        require.resolve("eta"),
        require.resolve("marked"),
        ...paths,
      ].map(read),
      templates.map(([dir, extensions]) =>
        listFiles(dir, extensions).map((file) => read(join(dir, file))),
      ),
      files.map(([dir, extensions]) =>
        listFiles(dir, extensions).map((file) => [file, stamp(join(dir, file))]),
      ),
    ]),
  );
}

export class BuildState {
  constructor(file, site) {
    this.file = file;
    this.site = site;
    this.pages = {}; // of this build: output file => [source key, output stamp]
    this.previous = {};
    try {
      const state = JSON.parse(readFileSync(file, "utf8"));
      if (state.site === site) this.previous = state.pages;
    } catch {
      // First build, or an unreadable file: render everything
    }
  }

  // Whether `output`, made from a source with this key, is still in place as
  // the previous build wrote it
  isCurrent(name, output, sourceKey) {
    const [key, written] = this.previous[name] ?? [];
    if (key !== sourceKey || stamp(output) !== written) return false;
    this.pages[name] = [key, written];
    return true;
  }

  wrote(name, output, sourceKey) {
    this.pages[name] = [sourceKey, stamp(output)];
  }

  // Render it again next time, whatever happens to its source
  forget(name) {
    delete this.pages[name];
  }

  save() {
    writeCacheFile(this.file, JSON.stringify({ site: this.site, pages: this.pages }));
  }
}
