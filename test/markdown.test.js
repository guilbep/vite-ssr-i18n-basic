import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse } from "yaml";
import {
  MarkdownRenderer,
  parseFrontmatter,
  parsePlainFrontmatter,
} from "../plugins/utils/markdown.js";
import { TextCache } from "../plugins/utils/cache.js";

test("plain frontmatter reads the same as with a YAML parser", () => {
  const values = [
    "Some title",
    "It's (really) fine, yes!",
    "a - b",
    "a-b/c.d",
    "trailing  ",
    "yes",
    "on",
    "Nan",
    "true",
    "TRUE",
    "null",
    "Null",
    "~",
    "42",
    "1e3",
    "0x1F",
    ".5",
    ".inf",
    "2026-01-01",
    "12:30",
    "a: b",
    "a:",
    "a #b",
    "a#b",
    '"quoted"',
    "'quoted'",
    "[a, b]",
    "{ a: 1 }",
    "|",
    ">",
    "&a b",
    "*a",
    "!!str a",
    "@a",
    "%a",
    "- a",
    "? a",
    "é",
    "a é",
    "Page française 3",
    "l’été",
    "",
    "a\\b",
    "a\tb",
  ];
  const sources = values.map((value) => `key: ${value}`);
  sources.push("a: b\nc: d", "a: b\na: c", "a: b\n  c", "a: b\n\nc: d", "a: b\r\nc: d", "- a: b");
  sources.push("true: a", "null: a", "a:b", "a : b", "a: b\n# note", "__proto__: a", "a.b: c");
  let plain = 0;
  for (const source of sources) {
    const data = parsePlainFrontmatter(source);
    if (!data) continue;
    plain++;
    assert.deepEqual(data, parse(source), source);
  }
  assert.ok(plain >= 10, `only ${plain} are read as plain`);
});

test("frontmatter", () => {
  const read = (yaml) => parseFrontmatter(`---\n${yaml}\n---\nbody`);
  assert.deepEqual(read("title: A\nn: 1\ntags: [a]").frontmatter, {
    title: "A",
    n: 1,
    tags: ["a"],
  });
  assert.deepEqual(read("").frontmatter, {});
  assert.deepEqual(read("# only a comment").frontmatter, {});
  assert.equal(read("title: A").body, "body");
  assert.throws(() => read("a: [b"));
});

test("a Markdown source is parsed once until it, or the parser, changes", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "markdown-"));
  t.after(() => rmSync(dir, { recursive: true }));
  const page = join(dir, "page.md");
  const eta = { render: (_layout, { body }) => body };
  const build = (source, options) => {
    writeFileSync(page, source);
    const renderer = new MarkdownRenderer(options);
    let parsed = 0;
    const { parse } = renderer;
    renderer.parse = (text) => {
      parsed++;
      return parse.call(renderer, text);
    };
    renderer.openCache(join(dir, "cache.json"));
    const html = renderer.render(page, { page: {} }, eta);
    renderer.cache?.save({ all: true });
    return [parsed, html];
  };
  const first = '<h1 id="a">A</h1>\n';
  assert.deepEqual(build("# A"), [1, first]);
  assert.deepEqual(build("# A"), [0, first]);
  assert.deepEqual(build("# B"), [1, '<h1 id="b">B</h1>\n']);
  assert.deepEqual(build("# A"), [1, first], "unused entries are dropped");

  // An extension may depend on anything: never cached
  const extensions = [{ renderer: { hr: () => "<hr class=x>" } }];
  assert.deepEqual(build("---", { extensions }), [1, "<hr class=x>"]);
  assert.deepEqual(build("---", { extensions }), [1, "<hr class=x>"]);

  const file = join(dir, "cache.json");
  const compute = () => "computed";
  assert.equal(new TextCache(file, "another version").get("# A", compute), "computed");
  new TextCache(file, "").save({ all: true }); // nothing asked for: left alone
  assert.deepEqual(build("# A"), [0, first]);
  writeFileSync(file, "{ broken");
  assert.deepEqual(build("# A"), [1, first]);
});

test("code is highlighted when asked for", () => {
  const html = (options, source) => new MarkdownRenderer(options).parse(source);
  const js = "```js title=x\nconst a = '<b>';\n```";
  assert.match(html({}, js), /^<pre><code class="language-js">const a = &#39;&lt;b&gt;&#39;;/);
  assert.equal(
    html({ highlight: true }, js),
    '<pre><code class="hljs language-js"><span class="hljs-keyword">const</span> a = ' +
      '<span class="hljs-string">&#x27;&lt;b&gt;&#x27;</span>;\n</code></pre>\n',
  );
  // One that is not among the common languages, then none and an unknown one
  assert.match(html({ highlight: true }, "```elixir\ndef a, do: 1\n```"), /hljs-keyword/);
  for (const source of ["```\na < b\n```", "    a < b", "```nope\na < b\n```"]) {
    assert.equal(html({ highlight: true }, source), html({}, source));
  }

  const highlight = (code, language) =>
    ({ a: `<i>${code}</i>`, b: `<pre class="mine">${code}</pre>` })[language];
  assert.equal(
    html({ highlight }, "```a\nx\n```"),
    '<pre><code class="hljs language-a"><i>x</i>\n</code></pre>\n',
  );
  assert.equal(html({ highlight }, "```b\nx\n```"), '<pre class="mine">x</pre>\n');
  assert.equal(html({ highlight }, "```c\nx\n```"), html({}, "```c\nx\n```"));
});

test("heading ids are unique, also when a page has thousands alike", () => {
  const ids = (source) =>
    [...new MarkdownRenderer().parse(source).matchAll(/ id="([^"]*)"/g)].map((match) => match[1]);
  assert.deepEqual(ids("# a\n# a-1\n# a\n# a\n# a-1\n# a-1-1\n# !\n# ?"), [
    "a",
    "a-1",
    "a-2",
    "a-3",
    "a-1-1",
    "a-1-1-1",
    "section",
    "section-1",
  ]);
  const start = performance.now();
  assert.equal(new Set(ids("# x\n".repeat(20_000))).size, 20_000);
  assert.ok(performance.now() - start < 5_000, "took too long"); // was over 10 s
});
