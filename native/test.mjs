// node native/test.mjs [program]: the native builder makes what the plugin
// makes, and rebuilds what it has to.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = dirname(here);
const program = resolve(process.env.SITE ?? join(here, "build/site"));
const work = mkdtempSync(join(tmpdir(), "native-site-"));
after(() => rmSync(work, { recursive: true }));

// A file of the same instant as its output counts as newer (clocks of file
// systems tick every 4 ms or so): these tests edit faster than that
const tick = () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
const put = (dir, files) => {
  tick();
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
  tick();
};
const build = (dir, ...args) => {
  const { status, stdout, stderr } = spawnSync(program, [dir, ...args], { encoding: "utf8" });
  return { status, out: stdout + stderr };
};
const files = (dir) =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name).slice(dir.length + 1))
    .sort();

let sites = 0;
const site = (extra) => {
  const dir = join(work, `site${sites++}`);
  put(dir, {
    "routes.config.json": JSON.stringify({
      basePath: { en: "/en", fr: "/fr" },
      routes: [
        {
          key: "about",
          path: { en: "/about", fr: "/a-propos" },
          title: { en: "About", fr: "À propos" },
        },
      ],
    }),
    "site.json": JSON.stringify({ siteUrl: "https://example.com" }),
    "src/data/en.json": JSON.stringify({ hello: "Hello {{name}}", only: "English" }),
    "src/data/fr.json": JSON.stringify({ hello: "Bonjour {{name}}" }),
    "src/layouts/main.html": "<title>{{ title }}</title>{{ raw body }}",
    "src/pages/about.md": "# About\n",
    ...extra,
  });
  const page = (name) => readFileSync(join(dir, "dist", name), "utf8");
  return { dir, page, edit: (changes) => put(dir, changes) };
};
const made = ({ out }) => Number(/(\d+) pages made/.exec(out)?.[1]);

test("the starter is byte for byte the plugin's", () => {
  const reference = join(work, "reference");
  cpSync(join(root, "create/template"), reference, { recursive: true });
  mkdirSync(join(reference, "node_modules"));
  symlinkSync(root, join(reference, "node_modules/vite-ssr-i18n-basic"));
  symlinkSync(join(root, "node_modules/vite"), join(reference, "node_modules/vite"));
  const plugin = spawnSync(process.execPath, [join(root, "create/index.js"), "build"], {
    cwd: reference,
    encoding: "utf8",
  });
  assert.equal(plugin.status, 0, plugin.stderr);

  const dir = join(work, "starter");
  for (const name of [
    "public",
    "routes.config.json",
    "src/data",
    "src/assets",
    "src/pages/about.md",
    "src/pages/about.fr.md",
  ]) {
    cpSync(join(root, "create/template", name), join(dir, name), { recursive: true });
  }
  cpSync(join(here, "starter"), dir, { recursive: true });
  assert.equal(build(dir).status, 0);
  assert.deepEqual(files(join(dir, "dist")), files(join(reference, "dist")));
  for (const name of files(join(dir, "dist"))) {
    assert.equal(
      readFileSync(join(dir, "dist", name), "utf8"),
      readFileSync(join(reference, "dist", name), "utf8"),
      name,
    );
  }
});

test("makes only the pages that changed", () => {
  const { dir, page, edit } = site({ "src/pages/other.md": "# Other\n" });
  assert.equal(made(build(dir)), 4);
  assert.equal(made(build(dir)), 0);
  edit({ "src/pages/other.md": "# Changed\n" });
  assert.equal(made(build(dir)), 2);
  assert.match(page("en/other.html"), /Changed/);
  edit({ "src/layouts/main.html": "<b>{{ title }}</b>" });
  assert.equal(made(build(dir)), 4);
  assert.equal(page("fr/a-propos.html"), "<b>About</b>");
});

test("a page that comes or goes changes the links to it", () => {
  const { dir, page, edit } = site({ "src/pages/about.md": "[the shop](shop.html)\n" });
  assert.match(
    build(dir).out,
    /\/en\/shop.html \(written "shop.html"\) does not exist: linked from about.md/,
  );
  edit({ "src/pages/shop.md": "# Shop\n" });
  assert.doesNotMatch(build(dir).out, /problem/);
  assert.match(page("en/about.html"), /href="\/en\/shop"/);
  rmSync(join(dir, "src/pages/shop.md"));
  assert.match(build(dir).out, /removed dist\/en\/shop.html[^]*does not exist/);
  assert.ok(!existsSync(join(dir, "dist/en/shop.html")));
});

test("a page of one language comes before the shared one", () => {
  const { dir, page } = site({ "src/pages/about.fr.md": "# Français\n" });
  build(dir);
  assert.match(page("fr/a-propos.html"), /Français/);
  assert.match(page("en/about.html"), /About/);
  rmSync(join(dir, "src/pages/about.fr.md"));
  build(dir);
  assert.match(page("fr/a-propos.html"), /About/);
});

test("lists of pages, newest first, follow their pages", () => {
  const { dir, page, edit } = site({
    "src/pages/news.html":
      "{{ layout main }}{{ each post in pages posts }}[{{ post.title }} {{ post.date }} {{ post.path }}]{{ end }}",
    "src/pages/posts/old.md": "---\ndate: 2024-01-01\n---\n# Old\n",
    "src/pages/posts/new.md": '---\ndate: "2025-01-01"\ntitle: Newer # really\n---\n',
  });
  build(dir);
  assert.match(
    page("en/news.html"),
    /\[Newer 2025-01-01 \/en\/posts\/new\]\[Old 2024-01-01 \/en\/posts\/old\]/,
  );
  edit({ "src/pages/posts/old.md": "---\ndate: 2026-01-01\n---\n# Old & new\n" });
  assert.equal(made(build(dir)), 4);
  assert.match(page("en/news.html"), /\[Old &amp; new 2026-01-01 [^\]]*\]\[Newer/);
});

test("the template language", () => {
  const { dir, page } = site({
    "src/pages/tags.html": [
      "{{ layout main }}{{ title = t hello name='Ana & Léa' }}",
      "<p>{{ t hello name='<b>' }}|{{ raw t hello name='<b>' }}|{{ t only }}|{{ locale }}|{{ direction }}</p>",
      "<p>{{ each l in languages }}{{ if l == locale }}[{{ upper l }}]{{ else }}{{ here l }}{{ end }}{{ end }}</p>",
      "<p>{{ each item in menu }}{{ item.title }}:{{ item.path }}{{ end }}|{{ url about }}|{{ full page.path }}|{{ page.key }}</p>",
      "<p>{{ if page.key != 'tags' }}no{{ else }}yes{{ end }}{{ include part }}</p>",
    ].join("\n"),
    "src/partials/part.html": "({{ 'text' }})",
  });
  build(dir);
  assert.equal(
    page("fr/tags.html"),
    "<title>Bonjour Ana &amp; Léa</title><p>Bonjour &lt;b&gt;|Bonjour <b>|English|fr|ltr</p> <p>/en/tags[FR]</p> " +
      "<p>À propos:/fr/a-propos|/fr/a-propos|https://example.com/fr/tags|tags</p> <p>yes(text)</p>",
  );
});

test("reports missing translations; `checks` can make that an error", () => {
  const { dir, edit } = site({ "src/layouts/main.html": "{{ t only }}{{ t nope }}" });
  const result = build(dir);
  assert.match(result.out, /3 problems found:/);
  assert.match(
    result.out,
    /src\/data\/fr.json has no "only": src\/layouts\/main.html shows the "en" text/,
  );
  assert.match(
    result.out,
    /src\/data\/en.json has no "nope": src\/layouts\/main.html shows the key/,
  );
  assert.equal(result.status, 0);
  edit({ "site.json": '{ "checks": "error" }' });
  assert.equal(build(dir).status, 1);
});

test("mistakes are told, with the file", () => {
  for (const [template, message] of [
    ["{{ if x }}", /src\/layouts\/main.html: an {{ if }} or {{ each }} has no {{ end }}/],
    ["{{ x", /src\/layouts\/main.html: {{ is not closed/],
    ["{{ nothing }}", /src\/layouts\/main.html: there is no "nothing"/],
    ["{{ url nothing }}", /there is no page "nothing"/],
    ["{{ include nothing }}", /there is no src\/partials\/nothing.html/],
    ["{{ layout main }}", /layouts are inside each other/],
    ["{{ asset /assets/styles/x.css }}", /there is no asset/],
  ]) {
    const result = build(site({ "src/layouts/main.html": template }).dir);
    assert.equal(result.status, 1, template);
    assert.match(result.out, message);
  }
  const { dir } = site({ "src/pages/about.md": "---\ntags: [a, b]\n---\n" });
  assert.match(build(dir).out, /src\/pages\/about.md: this value is not supported/);
});

test("stylesheets come after those they import, and get a hash", () => {
  const { dir, page } = site({
    "src/assets/css/site.css": '@import url("parts/base.css");\nb { color: red; }\n',
    "src/assets/css/parts/base.css": "a  { color : blue }\n",
    "src/layouts/main.html":
      "{{ asset /assets/styles/site.css }} {{ raw inline /assets/styles/site.css }}",
  });
  build(dir);
  const [path, css] = page("en/about.html").split(" ", 2);
  assert.match(path, /^\/assets\/styles\/site\.[0-9a-f]{8}\.css$/);
  assert.match(page(path), /^a.*blue}b{color:red}$/);
  assert.ok(page("en/about.html").includes(css));
});

test("scripts lose comments and spare spaces, or stay as they are", () => {
  const { dir, page } = site({
    "src/assets/js/a.js":
      "// one\nconst a = 1; /* two */\n\n  if (a) { alert( 'x  y' + `z  ${a}` ) }\n",
    "src/assets/js/b.js": "// one\nif (a) /b/.test(c)\n",
    "src/layouts/main.html": "{{ asset /assets/js/a.js }} {{ asset /assets/js/b.js }} ",
  });
  build(dir);
  const [a, b] = page("en/about.html").split(" ");
  assert.equal(page(a), "const a=1;\nif(a){alert('x  y' + `z  ${a}`)}");
  assert.equal(page(b), "// one\nif (a) /b/.test(c)\n");
});

test("dev serves the site, and pages reload after a change", async () => {
  const { dir, edit } = site({ "public/a b.txt": "hello", "src/pages/index.md": "# Home\n" });
  const server = spawn(program, ["dev", dir, "--port", "0"]);
  after(() => server.kill());
  let out = "";
  const url = await new Promise((resolve, reject) => {
    server.stdout.on("data", (data) => {
      out += data;
      const found = /http:\S+/.exec(out);
      if (found) resolve(found[0]);
    });
    server.on("exit", () => reject(new Error(out)));
  });
  const get = (path, options) => fetch(url + path, options);
  for (const path of ["/en/", "/en", "/en/index.html"])
    assert.match(await (await get(path)).text(), /Home.*EventSource/s);
  assert.equal(await (await get("/a%20b.txt?x")).text(), "hello");
  assert.equal((await get("/en/about")).headers.get("content-type"), "text/html; charset=utf-8");
  const missing = await get("/fr/nothing");
  assert.equal(missing.status, 404);
  assert.match(await missing.text(), /<html lang="fr">/);
  for (const path of ["/%2e%2e/site.json", "/..%2fsite.json", "/%00"])
    assert.equal((await get(path)).status, 404);
  assert.equal((await get("/en/", { method: "POST" })).status, 405);
  const { port } = new URL(url);
  const other = await new Promise((resolve) =>
    request({ port, path: "/en/", headers: { host: "evil.example" } }, (answer) =>
      resolve(answer.resume()),
    ).end(),
  );
  assert.equal(other.statusCode, 403);

  const events = (await get("/.site/events")).body.pipeThrough(new TextDecoderStream()).getReader();
  edit({ "src/pages/about.md": "# Changed\n" });
  assert.equal((await events.read()).value, "data: reload\n\n");
  assert.match(await (await get("/en/about")).text(), /Changed/);
  edit({ "src/layouts/main.html": "{{ nothing }}" });
  assert.match(
    (await events.read()).value,
    /^data: error: src\/layouts\/main.html: there is no "nothing"\n\n$/,
  );
  edit({ "src/layouts/main.html": "fixed {{ raw body }}", "src/pages/new/page.md": "# New\n" });
  assert.match((await events.read()).value, /^data: reload/);
  edit({ "src/pages/new/page.md": "# In a new folder\n" });
  assert.match((await events.read()).value, /^data: reload/);
  assert.match(await (await get("/en/new/page")).text(), /fixed.*In a new folder/);
});
