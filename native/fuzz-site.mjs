// node native/fuzz-site.mjs [seconds] [program]: sites with random mistakes.
// `site-check` has to build them, with the same pages both ways, or say what is
// wrong; a crash or a difference stops this.
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const template = join(dirname(here), "create/template");
const [seconds = 20, program = join(here, "build/site-check")] = process.argv.slice(2);
const work = mkdtempSync(join(tmpdir(), "native-fuzz-"));
const FILES = [
  "routes.config.json",
  "site.json",
  "src/data/fr.json",
  "src/layouts/main.html",
  "src/layouts/main.html",
  "src/layouts/main.html",
  "src/partials/header.html",
  "src/pages/index.html",
  "src/pages/about.md",
  "src/pages/about.fr.md",
  "src/assets/css/site.css",
];
const PARTS = [
  "{{ if title == 'x' }}",
  "{{ if page.section }}",
  "{{ else }}",
  "{{ end }}",
  "{{ if page.key == 'about' }} a=\"1\"{{ end }}",
  "{{ each l in languages }}",
  "{{ each p in pages x }}",
  "{{ raw body }}",
  "{{ title }}",
  "{{ page.path }}",
  "{{ here fr }}",
  "{{ page.nothing }}",
  "{{ include header }}",
  "{{ t a.b c='d' }}",
  "{{",
  "}}",
  "{",
  "}",
  "[",
  "]",
  ",",
  ":",
  '"',
  "'",
  "\n",
  "  ",
  " ",
  "<",
  ">",
  "<b>",
  "</b>",
  "<pre>",
  "</pre>",
  "<!--",
  "-->",
  "<title>",
  "</title>",
  '<a href="',
  '">',
  '<a href="{{ page.path }}">',
  '<img src="a.png">',
  'href="x y"',
  'src="',
  "=",
  "---\n",
  "title: x\n",
  "title:  a  b \n",
  "layout: none\n",
  "\\",
  "\\u12",
  "\u0002",
  "é",
  "\0",
  "# a\n",
  "- b\n",
  "../",
  "%",
  "/en",
  "null",
  "0",
];
const random = (n) => Math.floor(Math.random() * n);
const original = {};
const dir = join(work, "site");
cpSync(template, dir, { recursive: true });
cpSync(join(here, "starter"), dir, { recursive: true });
for (const name of FILES) original[name] = readFileSync(join(dir, name), "utf8");

const stop = Date.now() + seconds * 1000;
let built = 0;
let refused = 0;
while (Date.now() < stop) {
  const changed = {};
  for (let i = 1 + random(4); i > 0; i--) {
    const name = FILES[random(FILES.length)];
    const text = changed[name] ?? original[name];
    const at = random(text.length);
    const insert = Array.from({ length: random(4) }, () => PARTS[random(PARTS.length)]).join("");
    changed[name] = text.slice(0, at) + insert + text.slice(at + (random(3) ? 0 : random(40)));
  }
  for (const name of FILES) writeFileSync(join(dir, name), changed[name] ?? original[name]);
  const { status, signal, stderr } = spawnSync(program, [dir, "--all"], {
    encoding: "utf8",
    timeout: 10000,
  });
  if (signal || (status !== 0 && !stderr.startsWith("error: ")) || /the plan gives/.test(stderr)) {
    console.log(JSON.stringify(changed, null, 1));
    console.log(signal ?? status, stderr.slice(0, 3000));
    process.exit(1);
  }
  if (status) refused++;
  else built++;
}
console.log(`${built} sites built, ${refused} refused with a message, no crash, no difference`);
rmSync(work, { recursive: true });
