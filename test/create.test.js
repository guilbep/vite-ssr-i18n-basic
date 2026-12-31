import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const node = (cwd, ...args) => {
  const { status, stdout, stderr } = spawnSync(process.execPath, args, { cwd, encoding: "utf8" });
  return { status, log: stdout + stderr };
};

test("a new site builds without a problem", (t) => {
  mkdirSync(join(ROOT, "test/tmp"), { recursive: true });
  const dir = mkdtempSync(join(ROOT, "test/tmp/create-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const create = join(ROOT, "create/index.js");

  assert.equal(node(dir, create).status, 1, "a folder is required");
  const made = node(dir, create, "My Site");
  assert.equal(made.status, 0, made.log);
  const site = join(dir, "My Site");
  assert.equal(JSON.parse(readFileSync(join(site, "package.json"), "utf8")).name, "my-site");
  assert.match(node(dir, create, "My Site").log, /is not empty/);

  // What `npm install` would do
  mkdirSync(join(dir, "node_modules"));
  symlinkSync(ROOT, join(dir, "node_modules/vite-ssr-i18n-basic"), "junction");
  const { status, log } = node(site, join(ROOT, "node_modules/vite/bin/vite.js"), "build");
  assert.equal(status, 0, log);
  assert.doesNotMatch(log, /problems? found|warn/i);

  const read = (file) => readFileSync(join(site, "dist", file), "utf8");
  assert.match(read("en/index.html"), /<h1>Welcome<\/h1>/);
  assert.match(read("fr/index.html"), /<h1>Bienvenue<\/h1>.*href="\/fr\/a-propos"/s);
  assert.match(read("fr/a-propos.html"), /<title>À propos – Mon site<\/title>/);
  assert.ok(existsSync(join(site, "dist/favicon.svg")));
  assert.ok(existsSync(join(site, "dist/index.html")));
});
