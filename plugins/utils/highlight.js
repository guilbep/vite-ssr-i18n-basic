// highlight.js: colours the code of Markdown pages while building, with the
// highlight.js package if the site has installed it.
import { createRequire } from "node:module";
import { join } from "node:path";

// From the site's folder: the package is the site's, not ours
const requireFromSite = (name) => createRequire(join(process.cwd(), "package.json"))(name);

export function highlighterVersion() {
  try {
    return requireFromSite("highlight.js/package.json").version;
  } catch (err) {
    throw new Error("markdown.highlight needs a package: npm install -D highlight.js", {
      cause: err,
    });
  }
}

let highlighter;

// HTML of the code, or undefined for a language that is not known
export function highlightCode(code, language) {
  if (!highlighter) {
    highlighterVersion(); // or a clear error
    highlighter = requireFromSite("highlight.js/lib/common");
  }
  // The other 150 languages take longer to load: only when one is used
  if (!highlighter.getLanguage(language)) highlighter = requireFromSite("highlight.js");
  if (!highlighter.getLanguage(language)) return undefined;
  return highlighter.highlight(code, { language, ignoreIllegals: true }).value;
}
