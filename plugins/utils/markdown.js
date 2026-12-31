// markdown.js — render `.md` pages: frontmatter, optional Eta pass, marked,
// then the layout. Pages render straight from source, so the dev watcher
// on pagesDir reloads them like `.eta` pages.
import { readFileSync } from "fs";
import { createRequire } from "module";
import { fileURLToPath } from "url";
import { Marked } from "marked";
import { contentKey, TextCache } from "./cache.js";

const FRONTMATTER_RE = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/;

const require = createRequire(import.meta.url);

// A line `key: some text` which YAML reads as just that. Anything it could
// read otherwise (quotes, numbers, `: `, ` #`, …) is not plain.
const PLAIN_LINE_RE = /^([A-Za-z]\w*): +([A-Za-z][\w ,.()!?'/-]*?) *$/;
const KEYWORD_RE = /^(true|false|null)$/i;

// Most frontmatter is a few plain lines, and reading those here is faster than
// loading a YAML parser. Undefined when it takes one.
export function parsePlainFrontmatter(source) {
  const data = {};
  for (const line of source.split(/\r?\n/)) {
    const [, key, value] = PLAIN_LINE_RE.exec(line) ?? [];
    if (!key || KEYWORD_RE.test(key) || KEYWORD_RE.test(value) || Object.hasOwn(data, key)) {
      return undefined;
    }
    data[key] = value;
  }
  return data;
}

// GitHub-style heading slug from the heading's HTML: drop tags, entities
// and punctuation, lowercase, one dash per space.
export function slugify(html) {
  return html
    .replace(/<[^>]+>/g, "")
    .replace(/&[a-z0-9#]+;/gi, "")
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N} _-]/gu, "")
    .replace(/ /g, "-");
}

// Split `---` YAML frontmatter from the Markdown body.
export function parseFrontmatter(source) {
  const match = source.match(FRONTMATTER_RE);
  if (!match) return { frontmatter: {}, body: source };
  return {
    frontmatter: parsePlainFrontmatter(match[1]) ?? require("yaml").parse(match[1]) ?? {},
    body: source.slice(match[0].length),
  };
}

export class MarkdownRenderer {
  constructor(options = {}) {
    this.layout = options.layout || "/layouts/main";
    this.eta = options.eta ?? false; // run Eta over the source first
    this.etaPass = options.etaPass; // Eta instance for that pass
    this.ids = new Set(); // heading ids already used on the current page
    this.cache = null; // TextCache of a production build
    this.page = {}; // last file read, and what was parsed from it

    const ids = this.ids;
    this.marked = new Marked({ gfm: true });
    // Built-ins first: extensions registered after them take precedence.
    this.marked.use({
      renderer: {
        heading({ tokens, depth }) {
          const inner = this.parser.parseInline(tokens);
          const base = slugify(inner) || "section";
          let id = base;
          for (let n = 1; ids.has(id); n++) id = `${base}-${n}`;
          ids.add(id);
          return `<h${depth} id="${id}">${inner}</h${depth}>\n`;
        },
      },
      walkTokens(token) {
        // `other.md#x` → `other.html#x`: pages are emitted as .html.
        if (token.type !== "link" || /^([a-z]+:|#|\/\/)/i.test(token.href)) {
          return;
        }
        token.href = token.href.replace(/\.md(#|\?|$)/, ".html$1");
      },
    });
    const extensions = options.extensions || [];
    this.marked.use(...extensions);
    // An extension can read anything: no key would tell when it changed
    this.cacheable = extensions.length === 0;
  }

  // Keep the HTML of each Markdown source from one build to the next
  openCache(file) {
    if (!this.cacheable) return;
    const files = [fileURLToPath(import.meta.url), require.resolve("marked")];
    const code = files.map((path) => readFileSync(path, "utf8"));
    this.cache = new TextCache(file, contentKey(code.join("")));
  }

  parse(source) {
    this.ids.clear();
    return this.marked.parse(source);
  }

  // Page HTML for one `.md` file. `data` is what `.eta` pages get; `eta`
  // renders the layout.
  render(file, data, eta) {
    // A page's locales are rendered in a row, mostly from the same file:
    // what does not depend on the locale is parsed once.
    const raw = readFileSync(file, "utf8");
    if (raw !== this.page.raw) this.page = { raw, ...parseFrontmatter(raw) };
    const { frontmatter, body } = this.page;
    const source = (frontmatter.eta ?? this.eta) ? this.etaPass.renderString(body, data) : body;
    if (source !== this.page.source) {
      const parse = () => this.parse(source);
      this.page.source = source;
      this.page.content = this.cache ? this.cache.get(source, parse) : parse();
    }
    const { content } = this.page;
    const h1 = source.match(/^#\s+(.+)$/m);
    return eta.render(frontmatter.layout || this.layout, {
      ...data,
      frontmatter,
      title: frontmatter.title ?? (h1 ? h1[1].trim() : data.page.key),
      body: content,
    });
  }
}
