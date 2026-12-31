// Times a production build of a generated site: `npm run bench [files]`.
// Every Markdown file becomes one page per locale.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const files = Number(process.argv[2] ?? 1000);
const RUNS = 3;
const locales = ["en", "fr"];

const root = fileURLToPath(new URL("..", import.meta.url));
mkdirSync(join(root, "test/tmp"), { recursive: true });
const dir = mkdtempSync(join(root, "test/tmp/bench-"));
const write = (file, content) => {
  mkdirSync(join(dir, file, ".."), { recursive: true });
  writeFileSync(join(dir, file), content);
};

const section = (n) => `
## Section ${n}

Some **bold** text, a [link](page-0.md), \`code\` and a list:

- first item with *emphasis*
- second item, see <https://example.com>

| Column | Value |
| ------ | ----- |
| a      | ${n}  |

\`\`\`js
const answer = ${n};
\`\`\`
`;
const body = Array.from({ length: 12 }, (_, i) => section(i)).join("");

for (let i = 0; i < files; i++) {
  write(`src/pages/page-${i}.md`, `---\ntitle: Page ${i}\n---\n\n# Page ${i}\n${body}`);
}
write(
  "src/layouts/main.eta",
  `<!doctype html>
<html lang="<%= locale %>">
  <head><title><%= title %></title>
    <% for (const l of locales) { %><link rel="alternate" hreflang="<%= l %>" href="<%= getLocalizedUrl(page.path, l) %>"><% } %>
  </head>
  <body><%~ include("/partials/footer") %><%~ body %></body>
</html>`,
);
write("src/partials/footer.eta", "<footer><%= t('footer') %></footer>");
for (const l of locales) write(`src/data/${l}.json`, `{ "footer": "Footer ${l}" }`);
write("src/data/meta.json", "{}");
write(
  "routes.config.json",
  JSON.stringify({ locales, basePath: { en: "/en", fr: "/fr" }, routes: [] }),
);
write(
  "vite.config.js",
  `import { createMultiLocalePlugin } from "../../../plugins/multi-locale-plugin.js";
export default {
  plugins: [
    createMultiLocalePlugin({ locales: ${JSON.stringify(locales)} }),
    { name: "entry", resolveId: (id) => (id === "virtual:site" ? id : null), load: (id) => (id === "virtual:site" ? "" : null) },
  ],
  publicDir: false,
  build: { emptyOutDir: false, rollupOptions: { input: "virtual:site" } },
};`,
);

try {
  const times = [];
  for (let run = 0; run < RUNS; run++) {
    rmSync(join(dir, "dist"), { recursive: true, force: true });
    const start = performance.now();
    const vite = join(root, "node_modules/vite/bin/vite.js");
    const { status, stderr } = spawnSync(process.execPath, [vite, "build"], { cwd: dir });
    if (status !== 0) throw new Error(String(stderr));
    times.push(performance.now() - start);
  }
  const best = Math.min(...times);
  const pages = files * locales.length;
  console.log(
    `${pages} pages: ${(best / 1000).toFixed(2)} s, ${((best * 1000) / pages).toFixed(0)} µs per page (best of ${RUNS})`,
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
