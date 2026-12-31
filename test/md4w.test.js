import { test } from "node:test";
import assert from "node:assert/strict";
import { createSite } from "./helpers.js";
import { MarkdownRenderer } from "../plugins/utils/markdown.js";
import { JOBS } from "../plugins/utils/page-jobs.js";

const html = (source, options) => new MarkdownRenderer(options).parse(source);
const withMarked = (source, options) => html(source, { parser: "marked", ...options });
// Written differently, but the same to a browser
const same = (text) =>
  text
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/\s*(<[^>]+>)\s*/g, "$1")
    .trim();

test("md4w gives the same page as marked", () => {
  const sources = [
    "",
    "# A *b* & `c<d`\n\n## A b\n\n## A b\n\nSetext\n===\n\n### Été [à](x.md) Paris",
    "#tag, not a heading",
    "<h2>raw</h2>\n\n## Ours\n\n<h2 id='x'>raw</h2>",
    "[a](b.md) [b](c.md#d) [c](../e.md?f 'title') [d](https://x.y/z.md) [e](#f.md) [f](/g.mdx)",
    "[a][1]\n\n[1]: other.md#part",
    "www.example.com, https://example.com/a?b=1&c=2 and me@example.com.",
    '<a href="/x">see https://a.com and https://b.com</a> [x https://a.com](/y)',
    "~~gone~~ and ~this~, but ~3 W → ~$5 and ~~ a ~~ b",
    "| a | b |\n| :-: | --- |\n| `x\\|y` | c \\| d |\n\n`x\\|y`",
    "```js title=x\nconst a = '<b>' && \"c\";\n```\n\n```\nplain\n```\n\n    indented <b>",
    "- a\n- b\n  1. c\n\n> quote\n\n---\n\na  \nb\\\nc",
    '<div class="x">\n\n**b**\n\n</div>\n\na <b>c</b>',
  ];
  for (const source of sources) {
    assert.equal(same(html(source)), same(withMarked(source)), source);
  }
  assert.match(html("- [x] a\n- [ ] b"), /checked.*a<[^]*disabled>b/);
});

test("md4w code is highlighted", () => {
  const js = "- a\n\n  ```js\n  const a = '<b>' && \"\\|\";\n  ```\n";
  for (const highlight of [true, (code, lang) => `<pre class="${lang}">${code.length}</pre>`]) {
    assert.equal(same(html(js, { highlight })), same(withMarked(js, { highlight })));
  }
  // An empty block stays, as does one in an unknown language
  assert.match(html("```js\n```", { highlight: true }), /^<pre><code class="hljs language-js">/);
  for (const source of ["```nope\na < b\n```", "```\na\n```"]) {
    assert.equal(html(source, { highlight: true }), html(source));
  }
});

test("options that md4w cannot take are refused", () => {
  assert.throws(() => html("", { parser: "md4w", extensions: [{}] }), /extensions are for marked/);
  assert.throws(() => html("", { parser: "md5w" }), /"md5w" is not "marked" or "md4w"/);
});

test("a site is built with either parser, also by the workers", async (t) => {
  const site = createSite(t, "demo");
  site.write("src/pages/mail.md", "# Mail\n\nTo [us](about.md): me@example.com\n\n~a~ a~b~c");
  const build = async () => {
    const { ok, log } = await site.build();
    assert.ok(ok, log);
    return same(site.read("dist/en/mail.html"));
  };
  const before = await build();
  assert.match(before, /a~b~c/);
  const plugin = "createMultiLocalePlugin({";
  site.edit("vite.config.js", plugin, `${plugin} markdown: { parser: "marked" },`);
  // Nor is it taken from the cache of the other parser
  assert.equal(await build(), before.replace("a~b~c", "a<del>b</del>c"));

  const sources = ["# A\n\nwww.a.b", "# A\n\n~3 or ~4"];
  assert.deepEqual(
    await JOBS.parse({ sources }),
    sources.map((source) => html(source)),
  );
});

test("a large site is parsed with the chosen parser too", async (t) => {
  const site = createSite(t, "demo");
  site.edit(
    "vite.config.js",
    "createMultiLocalePlugin({",
    'createMultiLocalePlugin({ checks: false, markdown: { parser: "marked" },',
  );
  // Enough text for the plugin to use workers
  const text = "a~b~c d\n\n".repeat(20_000);
  for (let i = 0; i < 10; i++) site.write(`src/pages/big-${i}.md`, `# Page ${i}\n\n${text}`);
  const { ok, log } = await site.build();
  assert.ok(ok, log);
  for (let i = 0; i < 10; i++) {
    const page = site.read(`dist/en/big-${i}.html`);
    assert.ok(page.includes("a<del>b</del>c") && !page.includes("a~b~c"), `big-${i}.html`);
  }
});
