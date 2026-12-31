#!/usr/bin/env node
// Makes a new site from ./template, or builds the one in this folder:
//
//   npx vite-ssr-i18n-basic my-site
//   npx vite-ssr-i18n-basic build
import { cpSync, existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import module from "node:module";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const [folder, ...rest] = process.argv.slice(2);
if (folder === "build") {
  module.enableCompileCache?.(); // as Vite does
  const { build } = await import("../plugins/build.js");
  await build(rest);
} else {
  create();
}

function create() {
  if (!folder || folder.startsWith("-") || rest.length > 0) {
    console.error("Usage: npx vite-ssr-i18n-basic <folder>, or build");
    process.exit(1);
  }
  const dir = resolve(folder);
  if (existsSync(dir) && readdirSync(dir).some((name) => name !== ".git")) {
    console.error(`${dir} is not empty: choose another folder.`);
    process.exit(1);
  }

  const ours = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  const name = basename(dir)
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const site = {
    name: name || "my-site",
    private: true,
    type: "module",
    scripts: { dev: "vite", build: "vite build", preview: "vite preview" },
    devDependencies: {
      vite: ours.devDependencies.vite,
      "vite-ssr-i18n-basic": `^${ours.version}`,
    },
  };

  cpSync(fileURLToPath(new URL("template", import.meta.url)), dir, { recursive: true });
  // These two are written here, as npm would treat them as its own in a package
  writeFileSync(join(dir, "package.json"), `${JSON.stringify(site, null, 2)}\n`);
  writeFileSync(join(dir, ".gitignore"), "node_modules\ndist\n.tmp\n");

  console.log(`Your site is in ${dir}. Next:

  cd ${/\s/.test(folder) ? JSON.stringify(folder) : folder}
  npm install
  npm run dev
`);
}
