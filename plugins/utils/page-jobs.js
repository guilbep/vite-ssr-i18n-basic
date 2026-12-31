// page-jobs.js: work on pages that needs nothing but their text, so that it
// can be done on another core. See worker-pool.js.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { minifyHtml } from "./minify-html.js";

let renderer; // Of this thread. Loaded when needed: a build may have all its Markdown cached

export const JOBS = {
  // Markdown sources => their HTML
  async parse({ sources, highlight, parser }) {
    if (!renderer) {
      const { MarkdownRenderer } = await import("./markdown.js");
      renderer = new MarkdownRenderer({ highlight, parser });
    }
    return sources.map((source) => renderer.parse(source));
  },

  // Finished pages => undefined for each, or why it could not be written
  write({ pages, minify }) {
    return pages.map(({ file, html }) => {
      const content = minify ? minifyHtml(html) : html;
      try {
        try {
          writeFileSync(file, content);
        } catch (err) {
          if (err.code !== "ENOENT") throw err;
          // The first page of its folder
          mkdirSync(dirname(file), { recursive: true });
          writeFileSync(file, content);
        }
      } catch (err) {
        return err.message;
      }
    });
  },
};
