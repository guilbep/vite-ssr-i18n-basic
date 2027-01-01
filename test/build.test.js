import { test } from "node:test";
import assert from "node:assert/strict";
import { AssetProcessor } from "../plugins/utils/asset-processor.js";
import { createSite } from "./helpers.js";
import { readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import sharp from "sharp";

const built = async (site) => {
  const { ok, log } = await site.build();
  assert.ok(ok, log);
};
const has = (html, ...parts) => {
  for (const part of parts) assert.ok(html.includes(part), `no ${part} in ${html}`);
};

test("demo", { concurrency: true }, async (t) => {
  const site = createSite(t, "demo");
  site.write("public/logo.png", "logo");
  site.write(
    "src/pages/links.md",
    "# Links\n\n![logo](/logo.png)\n\n[about](/about) [team](about.md?a=1#team)\n",
  );
  site.write("src/assets/js/app.js", 'const u = "https://example.com"\nlet a = 1\n');
  await built(site);

  await t.test("emits every page and generated file", () => {
    for (const file of [
      "index.html",
      "sitemap-en.xml",
      "sitemap-fr.xml",
      "sitemap-index.xml",
      "en/index.html",
      "en/about.html",
      "en/404.html",
      "en/site.webmanifest",
      "fr/index.html",
      "fr/a-propos.html",
      "fr/404.html",
      "fr/site.webmanifest",
    ]) {
      assert.ok(site.exists(`dist/${file}`), `dist/${file} is missing`);
    }
  });

  await t.test("translates each locale", () => {
    has(site.read("dist/en/index.html"), "Welcome", '<html lang="en"');
    has(site.read("dist/fr/index.html"), '<html lang="fr"');
  });

  await t.test("links a page to its translations", () => {
    has(
      site.read("dist/en/about.html"),
      'hreflang="fr" href="https://example.com/fr/a-propos"',
      'href="/fr/a-propos"',
    );
    has(site.read("dist/sitemap-en.xml"), 'hreflang="fr" href="https://example.com/fr/a-propos"');
  });

  await t.test("finds a page by its key written as a link", () => {
    has(site.read("dist/fr/links.html"), 'href="/fr/a-propos?a=1#team"');
    has(site.read("dist/en/about.html"), 'href="/fr/a-propos"');
    has(site.read("dist/fr/index.html"), 'href="/fr/a-propos"');
    assert.ok(!site.read("dist/fr/a-propos.html").includes("/fr/about"));
  });

  await t.test("leaves links to public files alone", () => {
    has(site.read("dist/fr/links.html"), 'src="/logo.png"', 'href="/fr/a-propos"');
  });

  await t.test("never shows a key for a missing translation", () => {
    has(site.read("dist/en/404.html"), "<title>404 - Page Not Found</title>");
    assert.doesNotMatch(
      site.read("dist/en/404.html"),
      /stylesheet/,
      "links to files we do not have",
    );
    const manifest = JSON.parse(site.read("dist/en/site.webmanifest"));
    assert.equal(manifest.name, "Website");
  });

  await t.test("ships working JavaScript", () => {
    const manifest = JSON.parse(site.read("dist/asset-manifest.json"));
    const js = site.read(`dist${manifest["/assets/js/app.js"]}`);
    has(js, "https://example.com");
    assert.doesNotThrow(() => new Function(js));
  });

  await t.test("deletes the pages that are gone, and nothing else", async () => {
    site.write("dist/en/mine.html", "not the plugin's");
    site.remove("src/pages/links.md");
    await built(site);
    assert.ok(!site.exists("dist/en/links.html"));
    assert.ok(site.exists("dist/en/mine.html"));
    assert.ok(site.exists("dist/en/about.html"));
  });
});

test("single locale", async (t) => {
  const site = createSite(t, "single-locale");
  await built(site);

  await t.test("has no root redirect and keeps comments without minifyHtml", () => {
    assert.ok(!site.exists("dist/index.html"));
    has(site.read("dist/de/index.html"), "kept when minifyHtml is false");
  });

  await t.test("renders Markdown with frontmatter, ids, links and Eta", () => {
    has(
      site.read("dist/de/guide.html"),
      "<title>Guide</title>",
      '<h2 id="getting-started">',
      "/more#details",
      "&lt;%= not.evaluated %&gt;",
      "<footer>fixture</footer>",
    );
    has(site.read("dist/de/more.html"), "<p>Hallo</p>", "<li>second</li>");
  });

  await t.test("resolves relative links from the page's folder", () => {
    has(
      site.read("dist/de/frontend/setup.html"),
      'src="/de/frontend/img/branch.svg"',
      'href="/de/guide"',
      'href="/de/frontend/more"',
      'href="/de/frontend/more#top"',
    );
    assert.ok(site.exists("dist/de/frontend/img/branch.svg"));
    assert.ok(site.exists("dist/de/img/dot.svg"));
  });

  await t.test("resolves them with an empty basePath too", async () => {
    site.edit("routes.config.json", '"de": "/de"', '"de": ""');
    await built(site);
    has(
      site.read("dist/frontend/setup.html"),
      'src="/frontend/img/branch.svg"',
      'href="/guide"',
      'href="/frontend/more"',
      'href="/frontend/more#top"',
    );
    has(site.read("dist/guide.html"), 'src="/img/dot.svg"', 'href="/more#details"');
  });
});

const failures = {
  "without routes.config.json": [
    (site) => site.remove("routes.config.json"),
    /Cannot load .*routes\.config\.json/,
  ],
  "without a basePath for a locale": [
    (site) => site.write("routes.config.json", '{ "basePath": {}, "routes": [] }'),
    /basePath has no entry for locale "de"/,
  ],
  "on translations that are not valid JSON": [
    (site) => site.write("src/data/de.json", '{ "greeting": '),
    /de\.json is not valid JSON/,
  ],
  "on a page without a route": [
    (site) => site.write("src/pages/orphan.eta", "<p>orphan</p>"),
    /No route found for page key "orphan"/,
  ],
  "on a template that fails to render": [
    (site) => site.write("src/pages/broken.eta", "<%= missing.value %>"),
    /Error rendering \/de\/broken/,
  ],
  "on a Markdown page that fails to render": [
    (site) => site.write("src/pages/broken.md", "---\neta: true\n---\n<%= missing.value %>"),
    /Error rendering \/de\/broken/,
  ],
};
for (const [when, [breakSite, message]] of Object.entries(failures)) {
  test(`the build fails ${when}`, async (t) => {
    const site = createSite(t, "single-locale");
    breakSite(site);
    const { ok, log } = await site.build();
    assert.ok(!ok, "vite build passed");
    assert.match(log, message);
  });
}

test("images are encoded once, then come from the cache", async (t) => {
  const site = createSite(t, "demo");
  // A cache of its own, as a site with a package.json has
  site.edit("vite.config.js", "defineConfig({", 'defineConfig({\n  cacheDir: ".cache",');
  const image = (color) =>
    sharp({ create: { width: 64, height: 64, channels: 3, background: color } });
  site.write("src/assets/images/a.png", await image("red").png().toBuffer());
  site.write("src/assets/images/b.jpg", await image("blue").jpeg().toBuffer());
  site.write("src/assets/images/c.svg", "<svg/>");
  site.write("src/assets/images/broken.png", "not an image");

  const outputs = () => readdirSync(site.path("dist/assets/images")).sort();
  const cache = () => {
    const name = readdirSync(site.path(".cache")).find((f) => f.endsWith("-images"));
    return readdirSync(site.path(`.cache/${name}`)).map((f) => `.cache/${name}/${f}`);
  };
  await built(site);
  const first = outputs();
  assert.deepEqual(
    first.map((f) => f.replace(/\.[0-9a-f]{8}\./, ".")),
    ["a.png", "a.webp", "b.jpg", "b.webp", "broken.png", "c.svg"],
  );
  assert.equal(cache().length, 4, "a and b, each with its WebP version");
  const webp = first.find((f) => /^a.*webp$/.test(f));
  assert.equal(
    (await sharp(readFileSync(site.path(`dist/assets/images/${webp}`))).metadata()).format,
    "webp",
  );

  // Marked entries show up in the output: they are used, not encoded again
  for (const file of cache()) writeFileSync(site.path(file), "from the cache");
  rmSync(site.path("dist"), { recursive: true });
  await built(site);
  assert.deepEqual(outputs(), first);
  assert.equal(site.read(`dist/assets/images/${webp}`), "from the cache");

  // Entries of a removed image go away
  site.remove("src/assets/images/a.png");
  await built(site);
  assert.equal(cache().length, 2);
});

test("an incremental build renders what changed, and nothing else", async (t) => {
  const site = createSite(t, "demo");
  site.edit("vite.config.js", "defineConfig({", 'defineConfig({\n  cacheDir: ".cache",');
  site.edit(
    "vite.config.js",
    "createMultiLocalePlugin({",
    "createMultiLocalePlugin({\n incremental: true,\n checks: false,",
  );
  site.write("src/pages/one.md", "# One\n\n[logo](/logo.png)\n");
  site.write("src/pages/two.md", "# Two\n");
  const total = 8; // four pages in two locales
  const rendered = async () => {
    const { ok, log } = await site.build();
    assert.ok(ok, log);
    const [, pages, unchanged] = /✓ (\d+) pages, (\d+) unchanged/.exec(log);
    assert.equal(Number(pages), total);
    return pages - unchanged;
  };
  assert.equal(await rendered(), total);
  assert.equal(await rendered(), 0);

  site.write("src/pages/one.md", "# One, edited\n\n[logo](/logo.png)\n");
  assert.equal(await rendered(), 2);
  has(site.read("dist/fr/one.html"), "One, edited");

  // An output someone else changed or removed
  site.write("dist/en/two.html", "changed by another tool");
  site.remove("dist/fr/two.html");
  assert.equal(await rendered(), 2);
  has(site.read("dist/en/two.html"), "Two</h1>");
  has(site.read("dist/fr/two.html"), "Two</h1>");

  // What any page may depend on
  const layout = "src/layouts/main.eta";
  const changes = {
    "a layout": () => site.write(layout, `${site.read(layout)}<!-- -->`),
    "a translation": () => {
      const data = JSON.parse(site.read("src/data/fr.json"));
      site.write("src/data/fr.json", JSON.stringify({ ...data, added: "x" }));
    },
    "a script": () => site.write("src/assets/js/new.js", "let a = 1"),
    "a public file": () => site.write("public/logo.png", "logo"),
    "a route": () => site.edit("routes.config.json", "/a-propos", "/apropos"),
    "the configuration": () => site.write("vite.config.js", `${site.read("vite.config.js")}\n//`),
  };
  for (const [what, change] of Object.entries(changes)) {
    change();
    assert.equal(await rendered(), total, what);
    assert.equal(await rendered(), 0, `after ${what}`);
  }
  has(site.read("dist/fr/one.html"), 'href="/logo.png"');
});

test("without sharp, images are shipped as they are", async (t) => {
  const site = createSite(t, "demo");
  site.write("src/assets/images/a.png", "image");
  const assets = new AssetProcessor({
    srcDir: site.path("src"),
    outputDir: site.path("dist"),
    copyPublic: false,
  });
  assets.setProduction(true);
  assets.loadSharp = async () => undefined;
  await assets.processAssets();
  const manifest = assets.getManifest();
  assert.equal(site.read(`dist${manifest["/assets/images/a.png"]}`), "image");
  assert.ok(!("/assets/images/a.webp" in manifest), "no link to a file that does not exist");
});

test("a page with empty frontmatter builds", async (t) => {
  const site = createSite(t, "single-locale");
  site.write("src/pages/empty.md", "---\n\n---\n# Empty\n");
  await built(site);
  has(site.read("dist/de/empty.html"), "Empty</h1>");
});

test("a large site is built on several cores, with the same result", async (t) => {
  // Over the 1.5 MB of Markdown from which workers are used
  const text = (i) => `Text **${i}**, [link](other.md#a) and \`code\`.\n\n`.repeat(500);
  const sources = Array.from({ length: 80 }, (_, i) => [
    `page-${i}`,
    `---\ntitle: Page ${i}\n---\n# Page ${i}\n\n## Same\n\n## Same\n\n${text(i)}`,
  ]);
  const large = createSite(t, "demo");
  for (const [name, source] of sources) large.write(`src/pages/${name}.md`, source);
  const small = createSite(t, "demo");
  for (const [name, source] of sources.slice(0, 3)) small.write(`src/pages/${name}.md`, source);
  await Promise.all([built(large), built(small)]);

  for (const [name] of sources) assert.ok(large.exists(`dist/en/${name}.html`), name);
  for (const [name] of sources.slice(0, 3)) {
    for (const locale of ["en", "fr"]) {
      const file = `dist/${locale}/${name}.html`;
      assert.equal(large.read(file), small.read(file));
    }
  }
  has(large.read("dist/en/page-79.html"), 'id="same-1"', "<strong>79</strong>");

  await t.test("again, from the cache", async () => {
    const before = large.read("dist/fr/page-40.html");
    large.remove("dist/fr/page-40.html");
    await built(large);
    assert.equal(large.read("dist/fr/page-40.html"), before);
  });

  await t.test("names the page that fails", async () => {
    large.write("src/pages/page-50.md", "---\nlayout: /layouts/missing\n---\n# Broken\n");
    const { ok, log } = await large.build();
    assert.ok(!ok);
    assert.match(log, /Error rendering \/en\/page-50/);
  });

  await t.test("names the page that cannot be written", async () => {
    large.write("src/pages/page-50.md", "# Fine\n");
    large.remove("dist/en/page-60.html");
    large.write("dist/en/page-60.html/in-the-way", "a folder");
    const { ok, log } = await large.build();
    assert.ok(!ok);
    assert.match(log, /Error rendering \/en\/page-60/);
  });
});

test("a build finds missing translations and broken links", async (t) => {
  const site = createSite(t, "demo");
  await t.test("none in the demo", async () => {
    const { ok, log } = await site.build();
    assert.ok(ok, log);
    assert.doesNotMatch(log, /problems? found/);
  });

  site.write("public/my file.pdf", "pdf");
  site.edit("vite.config.js", "emit404s: true,", "emit404s: true,\n      incremental: true,");
  site.edit("vite.config.js", "defineConfig({", 'defineConfig({\n  cacheDir: ".cache",');
  site.edit("src/data/fr.json", '"subtitle"', '"soustitre"');
  site.write(
    "src/pages/links.md",
    `---\neta: true\n---\n<%= t("no.such") %> [ok](about.md) [ok](/about) [ok](/en/) [ok](#x)
[ok](https://example.org/gone) [ok](</my file.pdf>) [ok](about.md?a=1#b)
[page](gone.md#part) ![image](gone.png) [file](/gone.pdf)`,
  );
  const expected = [
    /fr\.json has no "homepage\.subtitle": index\.eta shows the "en" text/,
    /en\.json has no "no\.such": links\.md shows the key/,
    /fr\.json has no "no\.such": links\.md shows the key/,
    /\/en\/gone\.html \(written "gone\.html#part"\) does not exist: linked from links\.md/,
    /\/fr\/gone\.png/,
    /\/en\/gone\.pdf/,
    /9 problems found/,
  ];
  // An incremental build that renders nothing new still lists them
  for (const run of ["first", "second"]) {
    await t.test(`listed by the ${run} build`, async () => {
      const { ok, log } = await site.build();
      assert.ok(ok, log);
      for (const problem of expected) assert.match(log, problem);
    });
  }

  await t.test('fails the build with checks: "error"', async () => {
    site.edit("vite.config.js", "emit404s: true,", 'emit404s: true,\n      checks: "error",');
    const { ok, log } = await site.build();
    assert.ok(!ok);
    for (const problem of expected) assert.match(log, problem);
  });
});

test("images that share a name do not delete each other", async (t) => {
  const site = createSite(t, "demo");
  const image = (color) =>
    sharp({ create: { width: 32, height: 32, channels: 3, background: color } });
  site.write("src/assets/images/photo.jpg", await image("red").jpeg().toBuffer());
  site.write("src/assets/images/photo.webp", await image("blue").webp().toBuffer());
  site.write("src/assets/images/photo.png", await image("green").png().toBuffer());
  site.write("src/assets/images/photo.big.png", await image("white").png().toBuffer());
  for (const color of ["red", "yellow"]) {
    site.write("src/assets/images/photo.jpg", await image(color).jpeg().toBuffer());
    await built(site);
    const manifest = JSON.parse(site.read("dist/asset-manifest.json"));
    const images = Object.values(manifest).filter((path) => path.includes("photo"));
    assert.equal(images.length, 5, "a jpg, a webp, a png, and photo.big as png and webp");
    for (const path of images) assert.ok(site.exists(`dist${path}`), `${path} is missing`);
    // Of the earlier build, nothing is left
    assert.equal(
      readdirSync(site.path("dist/assets/images")).filter((file) => file.startsWith("photo"))
        .length,
      5,
    );
    // Given a path, sharp would keep the file open, and Windows then refuses the next build
    const webp = readFileSync(site.path(`dist${manifest["/assets/images/photo.webp"]}`));
    const own = await sharp(webp).stats();
    assert.equal(own.dominant.b > own.dominant.r, true, "the .webp made by hand");
  }
});

test("a page lists the Markdown pages in a folder", async (t) => {
  const site = createSite(t, "demo");
  site.edit("vite.config.js", "defineConfig({", 'defineConfig({\n  cacheDir: ".cache",');
  site.edit(
    "vite.config.js",
    "createMultiLocalePlugin({",
    "createMultiLocalePlugin({ incremental: true,",
  );
  site.write(
    "src/partials/posts.eta",
    `<ul>
<% for (const post of pagesIn('blog').filter((post) => !post.frontmatter.draft)) { %>
<li><a href="<%= post.path %>"><%= post.title %></a> <%= post.frontmatter.date %></li>
<% } %>
</ul>`,
  );
  site.write(
    "src/pages/blog.md",
    "---\nlayout: /layouts/blog\n---\n# Blog\n\n<!-- posts -->\n\nMore\n",
  );
  site.write(
    "src/layouts/blog.eta",
    `<% layout('/layouts/main') %>
<%~ body.replace('<!-- posts -->', () => include('/partials/posts')) %>`,
  );
  site.write("src/pages/blog/a.md", "---\ndate: 2026-01-02\n---\n# From the heading\n");
  site.write("src/pages/blog/b.md", "---\ntitle: Newest & best\ndate: 2026-10-01\n---\nText\n");
  site.write("src/pages/blog/b.fr.md", "---\ntitle: Le dernier\ndate: 2026-10-01\n---\nTexte\n");
  site.write("src/pages/blog/c.md", "No title, no date\n");
  site.write("src/pages/blog/d.md", "---\ntitle: Draft\ndraft: true\n---\n");
  site.write("src/pages/blogger.md", "# Not in the folder\n");
  const list = (locale) =>
    [
      ...site
        .read(`dist/${locale}/blog.html`)
        .matchAll(/<li><a href="(.*?)">(.*?)<\/a> (.*?)<\/li>/g),
    ]
      .map(([, ...parts]) => parts.join(" | "))
      .filter((item) => item.includes("/blog/"));

  await built(site);
  assert.deepEqual(list("en"), [
    "/en/blog/b | Newest &amp; best | 2026-10-01",
    "/en/blog/a | From the heading | 2026-01-02",
    "/en/blog/c | blog/c | undefined",
  ]);
  assert.equal(list("fr")[0], "/fr/blog/b | Le dernier | 2026-10-01");

  // The list follows the other pages, though its own source is the same
  site.write("src/pages/blog/a.md", "---\ndate: 2026-12-02\n---\n# Edited\n");
  site.remove("src/pages/blog/c.md");
  await built(site);
  assert.deepEqual(list("en"), [
    "/en/blog/a | Edited | 2026-12-02",
    "/en/blog/b | Newest &amp; best | 2026-10-01",
  ]);
});

test("a stylesheet comes after those it imports, to override them", async (t) => {
  const site = createSite(t, "demo");
  site.write("src/assets/css/first.css", "a { color: blue }");
  site.write("src/assets/css/second.css", '@import "./first.css";\na { color: green }');
  site.write("src/assets/css/order.css", '@import "./second.css";\na { color: red }');
  await built(site);
  const manifest = JSON.parse(site.read("dist/asset-manifest.json"));
  const css = site.read(`dist${manifest["/assets/styles/order.css"]}`);
  const order = ["#00f", "green", "red"].map((color) => css.replace("blue", "#00f").indexOf(color));
  assert.ok(order[0] >= 0 && order[0] < order[1] && order[1] < order[2], css);
});
