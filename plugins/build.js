// build.js: `vite-ssr-i18n-basic build`, a production build without starting
// Vite, which takes longer than rendering a small site.
//
// Vite has nothing to do in a build of this plugin alone: its bundle is empty.
// When a site needs something else of it, this runs `vite build` instead.
import { cpSync, existsSync } from "node:fs";
import module, { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const OURS = "multi-locale";
const CONFIG_FILES = ["js", "mjs", "ts", "cjs", "mts", "cts"].map((ext) => `vite.config.${ext}`);

// What a plugin may have without a part in the build: these are for the dev
// server, or for the bundle, of which nothing is kept
const HARMLESS = new Set([
  "name",
  "enforce",
  "apply",
  "resolveId",
  "load",
  "configureServer",
  "configurePreviewServer",
  "handleHotUpdate",
  "hotUpdate",
]);

// All that most configurations want of Vite. Loading it takes ~0.1 s.
const VITE_STUB = "data:text/javascript,export const defineConfig = (config) => config;";

class NeedsVite extends Error {}

// The configuration, and the site's files that it is made of
async function loadConfig(file) {
  if (!module.registerHooks) throw new NeedsVite("this needs Node 22.15 or later");
  const start = pathToFileURL(file).href;
  const files = new Set([start]);
  const hooks = module.registerHooks({
    resolve(specifier, context, next) {
      if (!files.has(context.parentURL)) return next(specifier, context);
      if (specifier === "vite") return { url: VITE_STUB, shortCircuit: true };
      const result = next(specifier, context);
      if (result.url.startsWith("file:") && !result.url.includes("/node_modules/")) {
        files.add(result.url);
      }
      return result;
    },
  });
  try {
    let { default: config } = await import(start);
    if (typeof config === "function") {
      config = config({
        command: "build",
        mode: "production",
        isSsrBuild: false,
        isPreview: false,
      });
    }
    return { config: await config, files: [...files].map((url) => fileURLToPath(url)) };
  } catch (err) {
    // Vite's own way to load it takes more, or else explains what is wrong
    throw new NeedsVite(`${file} does not load without it: ${err.message}`);
  } finally {
    hooks.deregister();
  }
}

async function flatten(plugins) {
  const list = await Promise.all([plugins].flat(Infinity));
  return list.some(Array.isArray) ? flatten(list) : list.filter(Boolean);
}

// This plugin, as often as the site has it, and the settings that Vite would
// have used, or an error with what it is needed for
async function prepare(config) {
  const plugins = (await flatten(config.plugins)).filter((plugin) => plugin.apply !== "serve");
  const ours = plugins.filter((plugin) => plugin.name === OURS);
  for (const plugin of plugins) {
    if (ours.includes(plugin)) continue;
    const hook = Object.keys(plugin).find((key) => !HARMLESS.has(key));
    if (hook) throw new NeedsVite(`the plugin "${plugin.name}" has "${hook}"`);
  }
  if (ours.length === 0) throw new NeedsVite("the configuration does not have this plugin");

  const settings = { ...config, build: { ...config.build } };
  for (const plugin of ours) {
    const { build, ...rest } = plugin.config(settings);
    Object.assign(settings, rest);
    Object.assign(settings.build, build);
  }
  const { build } = settings;
  const { input, plugins: bundlePlugins } = build.rollupOptions ?? build.rolldownOptions ?? {};
  for (const key of ["root", "mode", "builder", "environments"]) {
    if (config[key] !== undefined) throw new NeedsVite(`the configuration has "${key}"`);
  }
  for (const key of ["lib", "ssr", "watch"]) {
    if (build[key]) throw new NeedsVite(`the configuration has "build.${key}"`);
  }
  if (typeof input !== "string" || !input.startsWith("virtual:") || bundlePlugins) {
    throw new NeedsVite("the site has something for it to bundle");
  }
  if (build.emptyOutDir !== false) throw new NeedsVite('"build.emptyOutDir" is not false');
  return { ours, settings };
}

// Where Vite keeps its cache: next to the package.json that applies
function cacheDirectory(cacheDir) {
  if (cacheDir) return resolve(cacheDir);
  for (let dir = process.cwd(); ; dir = dirname(dir)) {
    if (existsSync(join(dir, "package.json"))) return join(dir, "node_modules/.vite");
    if (dir === dirname(dir)) return resolve(".vite");
  }
}

async function buildSite() {
  const file = CONFIG_FILES.map((name) => resolve(name)).find((path) => existsSync(path));
  if (!file) throw new Error("There is no vite.config.js in this folder.");
  const { config, files } = await loadConfig(file);
  const { ours, settings } = await prepare(config);

  process.env.NODE_ENV ??= "production";
  for (const plugin of ours) {
    plugin.configResolved({
      mode: "production",
      cacheDir: cacheDirectory(settings.cacheDir),
      configFile: file,
      configFileDependencies: files.slice(1),
    });
  }
  for (const plugin of ours) await plugin.buildStart();
  const { publicDir = "public", build } = settings;
  if (publicDir && build.copyPublicDir !== false && existsSync(publicDir)) {
    cpSync(publicDir, build.outDir ?? "dist", { recursive: true });
  }
  for (const plugin of ours) await plugin.writeBundle();
  for (const plugin of ours) await plugin.closeBundle.handler();
}

// `args` are for `vite build`
export async function build(args = []) {
  const start = performance.now();
  try {
    if (args.length > 0) throw new NeedsVite("of the options");
    await buildSite();
    console.log(`Built in ${((performance.now() - start) / 1000).toFixed(2)} s`);
  } catch (err) {
    if (!(err instanceof NeedsVite)) {
      console.error(`error during build:\n${err.stack}`);
      process.exitCode = 1;
      return;
    }
    if (args.length === 0) console.log(`Building with Vite: ${err.message}`);
    const vite = createRequire(resolve("package.json")).resolve("vite/package.json");
    process.argv = [process.execPath, join(dirname(vite), "bin/vite.js"), "build", ...args];
    await import(pathToFileURL(process.argv[1]).href);
  }
}
