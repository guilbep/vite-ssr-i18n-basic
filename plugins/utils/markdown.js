// markdown.js — render `.md` pages: frontmatter, optional Eta pass, md4w
// or marked, then the layout. Pages render straight from source, so the dev watcher
// on pagesDir reloads them like `.eta` pages.
import { readFileSync } from "fs";
import { createRequire } from "module";
import { contentKey, TextCache } from "./cache.js";
import { highlightCode, highlighterVersion } from "./highlight.js";
import { md4wVersion, renderMd4w } from "./md4w.js";
import { requireFromSite } from "./site-packages.js";

const FRONTMATTER_RE = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/;

const require = createRequire(import.meta.url);

// A line `key: some text` which YAML reads as just that. Anything it could
// read otherwise (quotes, numbers, `: `, ` #`, …) is not plain.
const PLAIN_LINE_RE = /^([A-Za-z]\w*): +(\p{L}[\p{L}\w ,.()!?'’/-]*?) *$/u;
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

// The site installs marked, if it wants its extensions
function markedVersion() {
  try {
    return requireFromSite("marked/package.json").version;
  } catch (err) {
    throw new Error(
      'markdown.extensions and parser: "marked" need a package: npm install -D marked',
      {
        cause: err,
      },
    );
  }
}

function createMarked({ headingId, highlight, link }, extensions) {
  const { Marked } = requireFromSite("marked");
  const marked = new Marked({ gfm: true });
  // Built-ins first: extensions registered after them take precedence.
  marked.use({
    renderer: {
      heading({ tokens, depth }) {
        const inner = this.parser.parseInline(tokens);
        return `<h${depth} id="${headingId(inner)}">${inner}</h${depth}>\n`;
      },
      code({ text, lang }) {
        const language = lang?.match(/^[\w+#.-]+/)?.[0];
        // false: go on with the default renderer
        return (highlight && language && highlight(text, language)) ?? false;
      },
    },
  });
  const rewriteLink = (token) => {
    token.href = link(token.href);
  };
  marked.use(
    extensions.length > 0
      ? // Before any renderer: an extension may have its own for links
        { walkTokens: (token) => token.type === "link" && rewriteLink(token) }
      : {
          renderer: {
            link(token) {
              rewriteLink(token);
              return false; // go on with the default renderer
            },
          },
        },
  );
  marked.use(...extensions);
  return marked;
}

export class MarkdownRenderer {
  constructor(options = {}) {
    this.layout = options.layout || "/layouts/main";
    this.eta = options.eta ?? false; // run Eta over the source first
    this.etaPass = options.etaPass; // Eta instance for that pass
    this.ids = new Map(); // heading ids used on the current page => the last number after them
    this.cache = null; // TextCache of a production build
    this.ahead = new Map(); // file => what readAhead() read
    this.page = {}; // last file read, and what was parsed from it

    // true for highlight.js, or a function (code, language) => HTML
    this.highlight = options.highlight ?? false;
    const highlight = this.highlight === true ? highlightCode : this.highlight;
    const extensions = options.extensions || [];
    this.parser = options.parser ?? (extensions.length > 0 ? "marked" : "md4w");

    // What both parsers do our way
    const hooks = {
      headingId: (html) => {
        const base = slugify(html) || "section";
        let id = base;
        // From where the last one stopped: a page may have thousands alike
        let n = this.ids.get(base) ?? 0;
        while (this.ids.has(id)) id = `${base}-${++n}`;
        this.ids.set(base, n);
        if (id !== base) this.ids.set(id, 0);
        return id;
      },
      highlight:
        highlight &&
        ((code, language) => {
          const html = highlight(code, language);
          if (html === undefined) return undefined;
          if (html.startsWith("<pre")) return `${html}\n`; // a block of its own
          return `<pre><code class="hljs language-${language}">${html}\n</code></pre>\n`;
        }),
      // `other.md#x` → `other.html#x`: pages are emitted as .html.
      link: (href) =>
        /^([a-z]+:|#|\/\/)/i.test(href) ? href : href.replace(/\.md(#|\?|$)/, ".html$1"),
    };
    if (this.parser === "md4w") {
      if (extensions.length > 0) {
        throw new Error('markdown.extensions are for marked: they do not work with parser: "md4w"');
      }
      this.version = `md4w ${md4wVersion()}`;
      this.toHtml = (source) => renderMd4w(source, hooks);
    } else if (this.parser === "marked") {
      this.version = `marked ${markedVersion()}`; // or a clear error
      const marked = createMarked(hooks, extensions);
      this.toHtml = (source) => marked.parse(source);
    } else {
      throw new Error(`markdown.parser: "${this.parser}" is not "marked" or "md4w"`);
    }
    // These can read anything: no key would tell when they changed
    this.cacheable = extensions.length === 0 && typeof this.highlight !== "function";
  }

  // Keep the HTML of each Markdown source from one build to the next
  openCache(file) {
    if (!this.cacheable) return;
    const own = ["./markdown.js", "./md4w.js"].map((name) => new URL(name, import.meta.url));
    const code = own.map((url) => readFileSync(url, "utf8"));
    code.push(this.version);
    if (this.highlight) code.push(highlighterVersion());
    this.cache = new TextCache(file, contentKey(code.join("")));
  }

  // Read these files before their pages are rendered. Returns how many
  // characters of Markdown they have, or 0 when workers cannot parse them.
  readAhead(files) {
    this.ahead.clear();
    if (!this.cache || this.eta) return 0;
    let size = 0;
    for (const file of files) {
      if (this.ahead.has(file)) continue;
      const raw = readFileSync(file, "utf8");
      const page = { raw, ...parseFrontmatter(raw) };
      page.key = contentKey(page.body);
      this.ahead.set(file, page);
      size += page.body.length;
    }
    return size;
  }

  // The pages among these files whose `body` is still to be parsed
  unparsed(files) {
    const pages = [...new Set(files)].map((file) => this.ahead.get(file)).filter(Boolean);
    return pages.filter((page) => !page.frontmatter.eta && !this.cache.has(page.key));
  }

  parse(source) {
    this.ids.clear();
    return this.toHtml(source);
  }

  // The title of a page: from its frontmatter, or else its first heading
  title({ frontmatter, body }, fallback) {
    return frontmatter.title ?? body.match(/^#\s+(.+)$/m)?.[1].trim() ?? fallback;
  }

  // What a list of pages shows about one `.md` file
  summary(file, key) {
    const page = this.ahead.get(file) ?? parseFrontmatter(readFileSync(file, "utf8"));
    return { title: this.title(page, key), frontmatter: page.frontmatter };
  }

  // Page HTML for one `.md` file. `data` is what `.eta` pages get; `eta`
  // renders the layout.
  render(file, data, eta) {
    // A page's locales are rendered in a row, mostly from the same file:
    // what does not depend on the locale is parsed once.
    const ahead = this.ahead.get(file);
    const raw = ahead?.raw ?? readFileSync(file, "utf8");
    if (raw !== this.page.raw) this.page = ahead ?? { raw, ...parseFrontmatter(raw) };
    const { frontmatter, body, key } = this.page;
    const source = (frontmatter.eta ?? this.eta) ? this.etaPass.renderString(body, data) : body;
    if (source !== this.page.source) {
      const parse = () => this.parse(source);
      this.page.source = source;
      const sourceKey = () => (source === body && key) || contentKey(source);
      this.page.content = this.cache ? this.cache.get(sourceKey(), parse) : parse();
    }
    const { content } = this.page;
    return eta.render(frontmatter.layout || this.layout, {
      ...data,
      frontmatter,
      title: this.title({ frontmatter, body: source }, data.page.key),
      body: content,
    });
  }
}
