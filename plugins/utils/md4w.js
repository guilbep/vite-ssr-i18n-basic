// md4w.js: Markdown to HTML with md4w (the C parser md4c, as WebAssembly), if
// the site has installed it.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { sitePackageDir } from "./site-packages.js";

const require = createRequire(import.meta.url);

let folder;
function md4wDir() {
  folder ??= sitePackageDir("md4w");
  if (!folder) throw new Error('markdown.parser: "md4w" needs a package: npm install -D md4w');
  return folder;
}

export function md4wVersion() {
  return JSON.parse(readFileSync(join(md4wDir(), "package.json"), "utf8")).version;
}

let toHtml;
function load() {
  // Not its index.js: that one can only load the WebAssembly asynchronously,
  // and from a path without spaces
  const { initWasm, mdToHtml, ParseFlags: flag } = require(join(md4wDir(), "js/md4w.js"));
  initWasm(new WebAssembly.Module(readFileSync(join(md4wDir(), "js/md4w-fast.wasm"))));
  // What GitHub does. Its own defaults take `#tag` for a heading.
  const parseFlags =
    flag.TABLES |
    flag.STRIKETHROUGH |
    flag.TASKLISTS |
    flag.PERMISSIVE_URL_AUTO_LINKS |
    flag.PERMISSIVE_EMAIL_AUTO_LINKS |
    flag.PERMISSIVE_WWW_AUTO_LINKS;
  return (source) => mdToHtml(source, { parseFlags });
}

// It ends each heading with a link to itself, which HTML in the source has not
const HEADING_END_RE =
  / <a class="anchor" aria-hidden="true" id="[^"]*" href="[^"]*"><\/a><\/h([1-6])>/g;
const CODE_BLOCK_RE = /<pre><code class="language-([\w+#.-]+)">([^]*?)<\/code><\/pre>\n?/g;
const LINK_RE = /(<a href=")([^"]*)/g;
const CELL_RE = /<t[dh][ >].*?<\/t[dh]>/g;
const DEL_RE = /<del>([^]*?)<\/del>/g;
const LINK_IN_LINK_RE = /(<a [^>]*>[^<]*)<a href="[^"]*">([^<]*)<\/a>/g;
const ENTITIES = { "&lt;": "<", "&gt;": ">", "&quot;": '"', "&amp;": "&" };

// `headingId(html)`, `highlight(code, language)` => HTML of the block or
// undefined, and `link(href)` do the same for every parser.
export function renderMd4w(source, { headingId, highlight, link }) {
  if (!source) return ""; // which it cannot read
  toHtml ??= load();
  let html = toHtml(source);
  if (html.includes("\\|")) {
    // An escaped `|` in the code of a table is still escaped
    html = html.replace(CELL_RE, (cell) => cell.replaceAll("\\|", "|"));
  }
  if (html.includes("<del>") && !source.includes("<del")) {
    // `~3 W → ~$5`: no strikethrough next to a space
    html = html.replace(DEL_RE, (del, inner) => {
      if (!/^\s|\s$/.test(inner)) return del;
      const mark = source.includes(`~~${/^[^<&]{0,20}/.exec(inner)[0]}`) ? "~~" : "~";
      return mark + inner + mark;
    });
  }
  // An address in the text of a link is made a link too
  for (let before; before !== html;) {
    before = html;
    html = html.replace(LINK_IN_LINK_RE, "$1$2");
  }
  if (highlight) {
    html = html.replace(CODE_BLOCK_RE, (block, language, escaped) => {
      const code = escaped.replace(/&(?:lt|gt|quot|amp);/g, (entity) => ENTITIES[entity]);
      return highlight(code.replace(/\n$/, ""), language) ?? block;
    });
  }
  html = html.replace(LINK_RE, (_, start, href) => start + link(href));

  let result = "";
  let done = 0;
  for (const { 0: end, 1: depth, index } of html.matchAll(HEADING_END_RE)) {
    const start = html.lastIndexOf(`<h${depth}>`, index);
    const inner = html.slice(start + 4, index);
    result += `${html.slice(done, start)}<h${depth} id="${headingId(inner)}">${inner}</h${depth}>`;
    done = index + end.length;
  }
  return result + html.slice(done);
}
