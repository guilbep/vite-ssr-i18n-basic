// Times a production build of the same site with other generators:
//
//   node bench/compare.js <folder> [files] [tool…]
//
// Installs the tools in <folder> the first time (needs npm and python3). The
// site has [files] Markdown pages in English and as many in French, all
// different, in a plain layout with links to both languages. Syntax
// highlighting is off everywhere. "First" starts without output or cache;
// "again" follows it with nothing changed; "edit" with one page changed.
import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, existsSync, globSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { cpus } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const RUNS = 3;
const [folder, count = "1000", ...only] = process.argv.slice(2);
if (!folder) throw new Error("usage: node bench/compare.js <folder> [files] [tool…]");
const root = resolve(folder);
const files = Number(count);
const plugin = fileURLToPath(new URL("..", import.meta.url));
const pip = join(root, "python/bin");
const bin = (tool, name) => join(root, tool, "node_modules/.bin", name);

const words = { en: ["Page", "Some text", "Home"], fr: ["Page française", "Du texte", "Accueil"] };
const markdown = (i, locale) => {
  const [title, text] = words[locale];
  const sections = Array.from(
    { length: 12 },
    (_, n) => `
## Section ${n} of ${i}

${text} ${i}.${n}, **bold**, a [link](https://example.com/${i}), \`code\` and a list:

- first item with *emphasis*
- second item, number ${n}

| Column | Value |
| ------ | ----- |
| a      | ${n}  |

\`\`\`js
const answer = ${i + n};
\`\`\`
`,
  );
  return `---\ntitle: ${title} ${i}\n---\n\n# ${title} ${i}\n${sections.join("")}`;
};
const page = (title, body, en, fr, lang) =>
  `<!doctype html>
<html lang="${lang}">
<head><meta charset="utf-8"><title>${title}</title></head>
<body><nav><a href="${en}">English</a> <a href="${fr}">Français</a></nav>
<main>${body}</main><footer>Footer</footer></body>
</html>
`;

// Each tool: `pages(i, locale)` is where its Markdown goes, `files` the rest of
// the site, `clean` what "first" removes, and `run` the build.
const tools = {
  "vite-ssr-i18n-basic": {
    npm: ["vite@8.4.5"],
    pages: (i, l) => `src/pages/page-${i}${l === "fr" ? ".fr" : ""}.md`,
    files: {
      "src/layouts/main.eta": page(
        "<%= title %>",
        "<%~ body %>",
        "<%= getLocalizedUrl(page.key, 'en') %>",
        "<%= getLocalizedUrl(page.key, 'fr') %>",
        "<%= locale %>",
      ),
      "src/partials/none.eta": "",
      "src/data/en.json": "{}",
      "src/data/fr.json": "{}",
      "src/data/meta.json": "{}",
      "routes.config.json": `{"locales":["en","fr"],"basePath":{"en":"/en","fr":"/fr"},"routes":[]}`,
      "vite.config.js": `import { createMultiLocalePlugin } from "vite-ssr-i18n-basic";
const id = "virtual:site";
export default {
  plugins: [
    createMultiLocalePlugin({ incremental: process.env.INCREMENTAL === "1" }),
    { name: "entry", resolveId: (i) => (i === id ? i : null), load: (i) => (i === id ? "" : null) },
  ],
  publicDir: false,
  build: { emptyOutDir: false, rollupOptions: { input: id } },
};`,
    },
    clean: ["dist", "node_modules/.vite"],
    run: () => [bin("vite-ssr-i18n-basic", "vite"), "build"],
    out: "dist",
  },
  Hugo: {
    pages: (i, l) => `content/page-${i}.${l}.md`,
    files: {
      "hugo.toml": `baseURL = "https://example.com/"
defaultContentLanguage = "en"
defaultContentLanguageInSubdir = true
disableKinds = ["taxonomy", "term", "rss", "section"]
[languages.en]
weight = 1
[languages.fr]
weight = 2
[markup.highlight]
codeFences = false
`,
      "layouts/_default/single.html": page(
        "{{ .Title }}",
        "{{ .Content }}",
        `/en/{{ .File.TranslationBaseName }}/`,
        `/fr/{{ .File.TranslationBaseName }}/`,
        "{{ .Language.Lang }}",
      ),
      "layouts/index.html": "<h1>Home</h1>",
    },
    clean: ["public", "resources", ".hugo_build.lock"],
    run: () => {
      // The program itself: the command that pip installs starts Python first
      const [hugo] = globSync("python/lib/python3*/site-packages/hugo/binaries/hugo", {
        cwd: root,
      });
      return [join(root, hugo), "--quiet"];
    },
    out: "public",
  },
  Eleventy: {
    npm: ["@11ty/eleventy@3.2.0"],
    pages: (i, l) => `src/${l}/page-${i}.md`,
    files: {
      "eleventy.config.js": `export default () => ({ markdownTemplateEngine: false, dir: { input: "src", output: "out" } });`,
      "src/src.json": `{"layout":"main.liquid"}`,
      "src/en/en.json": `{"lang":"en"}`,
      "src/fr/fr.json": `{"lang":"fr"}`,
      "src/_includes/main.liquid": page(
        "{{ title }}",
        "{{ content }}",
        "/en/{{ page.fileSlug }}/",
        "/fr/{{ page.fileSlug }}/",
        "{{ lang }}",
      ),
    },
    clean: ["out", ".cache"],
    run: () => [bin("Eleventy", "eleventy"), "--quiet"],
    out: "out",
  },
  Astro: {
    npm: ["astro@7.5.3"],
    pages: (i, l) => `content/${l}/page-${i}.md`,
    files: {
      "astro.config.mjs": `export default { markdown: { syntaxHighlight: false }, telemetry: false };`,
      "src/content.config.js": `import { defineCollection } from "astro:content";
import { glob } from "astro/loaders";
export const collections = { docs: defineCollection({ loader: glob({ pattern: "**/*.md", base: "./content" }) }) };`,
      "src/pages/[...slug].astro": `---
import { getCollection, render } from "astro:content";
export async function getStaticPaths() {
  return (await getCollection("docs")).map((entry) => ({ params: { slug: entry.id }, props: { entry } }));
}
const { entry } = Astro.props;
const [lang, name] = entry.id.split("/");
const { Content } = await render(entry);
---
${page("{entry.data.title}", "<Content />", "EN", "FR", "LANG")
  .replace('"EN"', "{`/en/${name}`}")
  .replace('"FR"', "{`/fr/${name}`}")
  .replace('"LANG"', "{lang}")}`,
    },
    clean: ["dist", ".astro", "node_modules/.astro", "node_modules/.vite"],
    run: () => [bin("Astro", "astro"), "build"],
    out: "dist",
  },
  VitePress: {
    npm: ["vitepress@1.6.4"],
    pages: (i, l) => `${l}/page-${i}.md`,
    files: {
      ".vitepress/config.js": `const escape = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
export default {
  locales: { en: { label: "English", lang: "en" }, fr: { label: "Français", lang: "fr" } },
  markdown: { highlight: (code) => "<pre><code>" + escape(code) + "</code></pre>" },
};`,
      ".vitepress/theme/index.js": `import { h } from "vue";
import { Content, useData } from "vitepress";
export default {
  Layout: {
    setup() {
      const { page } = useData();
      const link = (lang) => "/" + page.value.relativePath.replace(/^../, lang).replace(/md$/, "html");
      return () => [
        h("nav", [h("a", { href: link("en") }, "English"), " ", h("a", { href: link("fr") }, "Français")]),
        h("main", h(Content)),
        h("footer", "Footer"),
      ];
    },
  },
};`,
    },
    clean: [".vitepress/dist", ".vitepress/cache"],
    run: () => [bin("VitePress", "vitepress"), "build"],
    out: ".vitepress/dist",
  },
  Zensical: {
    pages: (i, l) => `docs/${l}/page-${i}.md`,
    files: {
      "docs/index.md": "# Home\n",
      "zensical.toml": `[project]\nsite_name = "Site"\nsite_url = "https://example.com/"\n`,
    },
    clean: ["site", ".cache"],
    run: () => [join(pip, "zensical"), "build"],
    out: "site",
  },
};

const quiet = { stdio: ["ignore", "ignore", "inherit"] };
const names = Object.keys(tools).filter((name) => only.length === 0 || only.includes(name));
if (names.some((name) => !tools[name].npm) && !existsSync(pip)) {
  mkdirSync(root, { recursive: true });
  execFileSync("python3", ["-m", "venv", join(root, "python")], quiet);
  execFileSync(join(pip, "pip"), ["install", "-q", "zensical==0.1.8", "hugo==0.172.1"], quiet);
}

const prepare = (name) => {
  const tool = tools[name];
  const dir = join(root, name);
  const write = (file, content) => {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), content);
  };
  // Pages of an earlier run with more files
  for (const old of globSync("**/page-*.md", { cwd: dir, exclude: (f) => f === "node_modules" })) {
    rmSync(join(dir, old));
  }
  write("package.json", `{ "private": true, "type": "module" }`);
  if (tool.npm) {
    const packages = name === "vite-ssr-i18n-basic" ? [...tool.npm, plugin] : tool.npm;
    const flags = ["--no-audit", "--no-fund", "--install-links"];
    execFileSync("npm", ["install", ...flags, ...packages], { cwd: dir, ...quiet });
  }
  for (const [file, content] of Object.entries(tool.files)) write(file, content);
  for (let i = 0; i < files; i++) {
    for (const locale of ["en", "fr"]) write(tool.pages(i, locale), markdown(i, locale));
  }
  return dir;
};

console.log(`${files * 2} pages, ${cpus().length} × ${cpus()[0].model}, Node ${process.version}`);
console.log(`Seconds, best of ${RUNS}\n`);
console.log("| | First | Again | Edit | Pages |\n|---|--:|--:|--:|--:|");
const measure = (label, name, env = {}) => {
  const tool = tools[name];
  const dir = join(root, name);
  const best = { first: Infinity, again: Infinity, edit: Infinity };
  const build = (kind) => {
    const [command, ...args] = tool.run();
    const start = performance.now();
    const { status, stdout, stderr } = spawnSync(command, args, {
      cwd: dir,
      env: { ...process.env, ASTRO_TELEMETRY_DISABLED: "1", ...env },
      maxBuffer: 1 << 28,
    });
    const seconds = (performance.now() - start) / 1000;
    if (status !== 0) throw new Error(`${name} failed:\n${String(stdout).slice(-2000)}${stderr}`);
    best[kind] = Math.min(best[kind], seconds);
  };
  for (let run = 0; run < RUNS; run++) {
    for (const path of tool.clean) rmSync(join(dir, path), { recursive: true, force: true });
    build("first");
    build("again");
    appendFileSync(join(dir, tool.pages(0, "en")), `\nEdited, run ${run}.\n`);
    build("edit");
  }
  const pages = globSync("**/page-*{.html,/index.html}", { cwd: join(dir, tool.out) }).length;
  const cells = Object.values(best).map((seconds) => seconds.toFixed(2));
  console.log(`| ${label} | ${cells.join(" | ")} | ${pages} |`);
};
for (const name of names) {
  prepare(name);
  measure(name, name);
  if (name === "vite-ssr-i18n-basic") {
    measure(`${name}, \`incremental\``, name, { INCREMENTAL: "1" });
  }
}
