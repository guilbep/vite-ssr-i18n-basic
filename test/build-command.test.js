import { test } from "node:test";
import assert from "node:assert/strict";
import { globSync, readFileSync, rmSync } from "node:fs";
import module from "node:module";
import { join } from "node:path";
import { createSite } from "./helpers.js";

// Before Node 22.15, the command always runs Vite
const skip = module.registerHooks ? false : "needs module.registerHooks";

const files = (dir) =>
  Object.fromEntries(
    globSync("**/*", { cwd: dir, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name))
      .map((file) => [file.slice(dir.length), readFileSync(file, "base64")]),
  );

async function sameAsVite(site) {
  const vite = await site.build();
  assert.ok(vite.ok, vite.log);
  const expected = files(site.path("dist"));
  assert.ok(Object.keys(expected).length > 2);
  rmSync(site.path("dist"), { recursive: true });
  const ours = await site.build({ vite: false });
  assert.ok(ours.ok, ours.log);
  assert.deepEqual(files(site.path("dist")), expected);
  return ours.log;
}

for (const name of ["demo", "single-locale"]) {
  test(`the build command makes the same ${name} site as Vite`, { skip }, async (t) => {
    const site = createSite(t, name);
    site.write("src/pages/post.md", "# Post\n\n[logo](/logo.png)\n");
    site.write("public/logo.png", "logo");
    site.edit("vite.config.js", "publicDir: false", 'publicDir: "public"');
    assert.match(await sameAsVite(site), /Built in/);
  });
}

test("the build command runs Vite when a site needs it", async (t) => {
  const site = createSite(t, "demo");
  const config = site.read("vite.config.js");
  const cases = [
    ["plugins: [", 'plugins: [{ name: "x", transform() {} },', /the plugin "x" has "transform"/],
    ["emptyOutDir: false", "emptyOutDir: undefined", /"build.emptyOutDir" is not false/],
    ["publicDir: false", "publicDir: __dirname && false", /does not load without it/],
    [
      'import { defineConfig } from "vite"',
      'import { defineConfig, mergeConfig } from "vite"',
      /./,
    ],
  ];
  for (const [from, to, why] of cases) {
    site.write("vite.config.js", config);
    site.edit("vite.config.js", from, to);
    const { ok, log } = await site.build({ vite: false });
    assert.ok(ok, log);
    assert.match(log, /Building with Vite: /);
    assert.match(log, /built in/);
    if (!skip) assert.match(log, why);
  }
});

test("the build command fails when the build does", async (t) => {
  const site = createSite(t, "demo");
  site.write("src/pages/broken.md", "---\neta: true\n---\n<%= nothing.here %>\n");
  const { ok, log } = await site.build({ vite: false });
  assert.equal(ok, false);
  assert.match(log, /broken/);
});

test("an incremental build follows what the configuration imports", { skip }, async (t) => {
  const site = createSite(t, "demo");
  site.write("locales.js", 'export const names = "a";\n');
  site.edit(
    "vite.config.js",
    "createMultiLocalePlugin({",
    "createMultiLocalePlugin({ incremental: true,",
  );
  site.edit(
    "vite.config.js",
    "export default",
    'import { names } from "./locales.js";\nexport default',
  );
  site.edit(
    "vite.config.js",
    "defineConfig({",
    'defineConfig({ cacheDir: ".cache", define: { names },',
  );
  const unchanged = async () => {
    const { ok, log } = await site.build({ vite: false });
    assert.ok(ok, log);
    assert.match(log, /Built in/);
    return Number(/, (\d+) unchanged/.exec(log)[1]);
  };
  assert.equal(await unchanged(), 0);
  assert.ok((await unchanged()) > 0);
  site.write("locales.js", 'export const names = "b";\n');
  assert.equal(await unchanged(), 0);
});
