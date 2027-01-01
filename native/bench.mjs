// node native/bench.mjs [pages]: how long the native builder takes, with its
// assembly and without, and the plugin's own build command, on the same pages.
// The pages are those of bench/compare.js, which has the other generators.
import { spawnSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { availableParallelism, cpus, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROUNDS = 7;
const count = Number(process.argv[2] ?? 1000);
const here = dirname(fileURLToPath(import.meta.url));
const root = dirname(here);
const work = mkdtempSync(join(tmpdir(), "native-bench-"));

const words = { "": ["Page", "Some text"], ".fr": ["Page française", "Du texte"] };
const markdown = (i, [title, text]) =>
  `---\ntitle: ${title} ${i}\n---\n\n# ${title} ${i}\n${Array.from(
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
  ).join("")}`;

const native = join(work, "native");
const plugin = join(work, "plugin");
for (const dir of [native, plugin]) {
  cpSync(join(root, "create/template"), dir, { recursive: true });
  for (let i = 0; i < count; i++) {
    for (const [end, text] of Object.entries(words))
      writeFileSync(join(dir, `src/pages/page-${i}${end}.md`), markdown(i, text));
  }
}
cpSync(join(here, "starter"), native, { recursive: true });
// The plugin can also make only what changed, when asked to
const config = join(plugin, "vite.config.js");
writeFileSync(
  config,
  readFileSync(config, "utf8").replace("createMultiLocalePlugin({", "$& incremental: true,"),
);
mkdirSync(join(plugin, "node_modules"));
symlinkSync(root, join(plugin, "node_modules/vite-ssr-i18n-basic"));
symlinkSync(join(root, "node_modules/vite"), join(plugin, "node_modules/vite"));

const builders = {
  "plugin, its build command": {
    dir: plugin,
    command: [process.execPath, join(root, "create/index.js"), "build"],
  },
  "native, without assembly": {
    dir: native,
    command: [join(here, "build/site")],
    env: { NO_ASSEMBLY: "1" },
  },
  native: { dir: native, command: [join(here, "build/site")] },
};
const run = ({ dir, command: [program, ...args], env }) => {
  const start = process.hrtime.bigint();
  const { status, stderr } = spawnSync(program, args, {
    cwd: dir,
    env: { ...process.env, ...env },
    encoding: "utf8",
  });
  if (status !== 0) throw new Error(`${program}: ${stderr}`);
  return Number(process.hrtime.bigint() - start) / 1e6;
};
console.log(
  `${count * 2 + 4} pages, ${availableParallelism()} cores of ${cpus()[0].model}; best of ${ROUNDS}, whole process, in ms\n`,
);
console.log("| | First build | One page edited | Nothing changed |\n| - | - | - | - |");
for (const [name, builder] of Object.entries(builders)) {
  const times = [[], [], []];
  for (let round = 0; round < ROUNDS; round++) {
    for (const folder of ["dist", ".site", "node_modules/.vite"])
      rmSync(join(builder.dir, folder), { recursive: true, force: true });
    times[0].push(run(builder));
    writeFileSync(
      join(builder.dir, "src/pages/page-0.md"),
      `${markdown(0, words[""])}\nEdit ${round}\n`,
    );
    times[1].push(run(builder));
    times[2].push(run(builder));
  }
  console.log(`| ${name} | ${times.map((list) => Math.min(...list).toFixed(1)).join(" | ")} |`);
}
console.log("\nThe Markdown converters alone, on one core:");
const pages = readdirSync(join(native, "src/pages")).filter((name) => name.endsWith(".md"));
const { stdout } = spawnSync(join(here, "build/bench"), pages, {
  cwd: join(native, "src/pages"),
  encoding: "utf8",
});
console.log(stdout);
rmSync(work, { recursive: true });
