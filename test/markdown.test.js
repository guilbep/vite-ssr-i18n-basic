import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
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

test("a large site is parsed on several cores, with the same result", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "markdown-"));
  t.after(() => rmSync(dir, { recursive: true }));
  const eta = { render: (_layout, { body }) => body };
  const files = Array.from({ length: 80 }, (_, i) => {
    const file = join(dir, `page-${i}.md`);
    const text = `\n\n## Same\n\n${`Text **${i}**, [link](other.md#a). `.repeat(700)}`;
    writeFileSync(file, `---\ntitle: Page ${i}\n---\n# Page ${i}${text}${text}`);
    return file;
  });
  const render = async (parallel) => {
    const renderer = new MarkdownRenderer();
    renderer.openCache(join(dir, "none.json"));
    if (parallel) renderer.parseAhead(files);
    const waited = files.filter((file) => renderer.ready(file)).length;
    const pages = [];
    for (const file of files) {
      await renderer.ready(file);
      pages.push(renderer.render(file, { page: {} }, eta));
    }
    return [waited, pages];
  };
  const [, alone] = await render(false);
  const [waited, parallel] = await render(true);
  assert.equal(waited, availableParallelism() > 1 ? files.length : 0);
  assert.deepEqual(parallel, alone);
  assert.match(alone[7], /id="same-1"[^]*href="other\.html#a"/);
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
