// site-checks.js: mistakes that leave a page looking fine to the build, found
// while it renders: translations that are missing, and links to nothing.
import { statSync } from "node:fs";
import { join } from "node:path";
import { decodePath } from "./locale-utils.js";

const MAX_REPORTED = 20;

const isFile = (path) => statSync(path, { throwIfNoEntry: false })?.isFile() ?? false;

// Whether a URL path of the site leads to a file, as static hosts look it up
function leadsToFile(dir, path) {
  const name = decodePath(path);
  if (name.endsWith("/")) return isFile(join(dir, name, "index.html"));
  return ["", ".html", "/index.html"].some((end) => isFile(join(dir, name + end)));
}

export class SiteChecks {
  constructor() {
    this.clear();
  }

  clear() {
    this.translations = new Map(); // locale => Map of key => { shown, pages }
    this.links = new Map(); // path => { link, pages }
  }

  // `shown`: the locale whose text is shown instead, if any
  missingTranslation(page, key, shown) {
    const { locale } = page;
    if (!this.translations.has(locale)) this.translations.set(locale, new Map());
    const keys = this.translations.get(locale);
    if (!keys.has(key)) keys.set(key, { shown, pages: new Set() });
    keys.get(key).pages.add(page);
  }

  // `url` is what `link`, as written in the page, was turned into
  link(page, url, link) {
    if (url[0] !== "/" || url[1] === "/") return; // another site, or this page
    const path = url.replace(/[?#].*$/, "");
    const known = this.links.get(path);
    if (known) known.pages.add(page);
    else this.links.set(path, { link, pages: new Set([page]) });
  }

  // Once all files are in `dir`. Returns the problems, and the pages that have
  // any.
  find({ dir, dataDir }) {
    const problems = [];
    const pages = new Set();
    const add = (users, problem) => {
      const [first] = users;
      const more = users.size > 1 ? ` and ${users.size - 1} more` : "";
      problems.push(problem(`${first.relTemplate}${more}`));
      for (const page of users) pages.add(page);
    };
    for (const [locale, keys] of this.translations) {
      for (const [key, { shown, pages: users }] of keys) {
        const instead = shown ? `shows the "${shown}" text` : "shows the key";
        add(users, (by) => `${dataDir}/${locale}.json has no "${key}": ${by} ${instead}`);
      }
    }
    for (const [path, { link, pages: users }] of this.links) {
      if (leadsToFile(dir, path)) continue;
      const written = link === path ? "" : ` (written "${link}")`;
      add(users, (by) => `${path}${written} does not exist: linked from ${by}`);
    }
    return { problems, pages };
  }
}

export function formatProblems(problems) {
  const lines = problems.slice(0, MAX_REPORTED).map((problem) => `   ${problem}`);
  const rest = problems.length - lines.length;
  if (rest > 0) lines.push(`   … and ${rest} more`);
  return [`${problems.length} problem${problems.length > 1 ? "s" : ""} found:`, ...lines].join(
    "\n",
  );
}
