/**
 * Multi-Locale Vite Plugin
 *
 * Static site generator with i18n support. Renders Eta templates into one
 * HTML file per page per locale, plus per-locale sitemaps, 404s, and
 * webmanifests.
 *
 * Utils:
 * - locale-utils.js: route/locale helpers, translator, link rewriter
 * - asset-processor.js: CSS/JS/image pipeline with cache-busting hashes
 * - page-renderer.js: per-locale page rendering
 *
 * Generators (using bundled .eta templates from plugins/templates/):
 * - sitemap-generator.js: per-locale sitemap.xml + sitemap-index.xml
 * - notfound-generator.js: per-locale 404.html
 * - webmanifest-generator.js: per-locale site.webmanifest
 * - root-redirect-generator.js: root index.html with language detection
 */

import { resolve, relative, join, dirname, extname, sep } from "path";
import {
  readFileSync,
  writeFileSync,
  mkdirSync,
  existsSync,
  statSync,
  rmSync,
  copyFileSync,
} from "fs";
import { availableParallelism } from "os";
import { setImmediate } from "timers/promises";
import { fileURLToPath } from "url";
import { Eta } from "eta";

// Import refactored modules
import { AssetProcessor, OPTIMIZABLE_IMAGE_EXTENSIONS } from "./utils/asset-processor.js";
import { JOBS } from "./utils/page-jobs.js";
import { PageRenderer } from "./utils/page-renderer.js";
import { WorkerPool } from "./utils/worker-pool.js";
import { SitemapGenerator } from "./generators/sitemap-generator.js";
import { NotFoundGenerator } from "./generators/notfound-generator.js";
import { WebmanifestGenerator } from "./generators/webmanifest-generator.js";
import { RootRedirectGenerator } from "./generators/root-redirect-generator.js";
import { MarkdownRenderer } from "./utils/markdown.js";
import { listFiles } from "./utils/files.js";
import { BuildState, siteKey } from "./utils/build-state.js";
import { contentKey } from "./utils/cache.js";
import { highlighterVersion } from "./utils/highlight.js";
import { SiteChecks, formatProblems } from "./utils/site-checks.js";
import {
  parsePageFile,
  loadRoutesConfig,
  loadLocaleData,
  loadMetaData,
  getRoutePath,
  generateHash,
} from "./utils/locale-utils.js";

// Characters of Markdown from which starting workers pays off
const PARALLEL_SIZE = 1_500_000;
const BATCH = 32; // pages a worker gets at once

const EMPTY_ENTRY = "virtual:multi-locale";
const CLIENT_URL = "/@multi-locale/client";

// The watcher's events that make a rebuild
const EVENT_LABELS = {
  change: "📝 File changed",
  add: "➕ File added",
  unlink: "🗑️  File deleted",
};

export function multiLocalePlugin(options = {}) {
  const {
    srcDir = "src",
    pagesDir = "src/pages",
    layoutsDir = "src/layouts",
    partialsDir = "src/partials",
    dataDir = "src/data",
    outputDir = "dist",
    devOutputDir = ".tmp", // Separate directory for development
    defaultLocale = "en",
    locales = ["en", "fr"],
    siteUrl = "https://example.com",
    localesMeta = {},
    emitSitemaps = true,
    emit404s = true,
    emitWebmanifest = true,
    linkRewrite = "safety-net",
    copyPublic = true, // Option to disable public directory copying
    // A language-detection redirect at the site root only makes sense with
    // more than one locale; with one, it would overwrite a page routed to /.
    emitRootRedirect = locales.length > 1,
    minifyHtml = true,
    checks = "warn", // Missing translations and broken links: "warn", "error" or false
    incremental = false, // Production builds skip the pages that did not change
    markdown = {}, // { layout, eta, highlight, parser, extensions } for .md pages
  } = options;

  // Checked when a build or dev server starts, not when vite.config.js
  // loads, so a generator running earlier can still create pagesDir.
  function assertRequiredDirs() {
    const requiredDirs = [srcDir, pagesDir, layoutsDir, partialsDir, dataDir];
    for (const dir of requiredDirs) {
      if (!existsSync(dir)) {
        throw new Error(
          `Required directory "${dir}" does not exist. Please create it or adjust your plugin configuration.`,
        );
      }
    }
  }

  // Validate locales configuration
  if (!Array.isArray(locales) || locales.length === 0) {
    throw new Error("locales must be a non-empty array");
  }

  if (![false, "warn", "error"].includes(checks)) {
    throw new Error('checks must be "warn", "error" or false');
  }

  if (!locales.includes(defaultLocale)) {
    throw new Error(`defaultLocale "${defaultLocale}" must be included in locales array`);
  }

  let isServing = false;
  let server = null;
  let isProduction = false;
  let currentOutputDir = outputDir; // Will be set based on mode
  let currentRoutes = null; // Routes of the last generatePages()
  let configFiles = []; // vite.config.js and what it imports
  let cacheDir = null; // Vite's cacheDir, set in configResolved
  let buildState = null; // BuildState of the last incremental build
  let built = false; // Whether this build wrote its files
  const siteChecks = checks ? new SiteChecks() : null;

  // Initialize component modules with correct output directory
  const assetProcessor = new AssetProcessor({
    srcDir,
    outputDir: isProduction ? outputDir : devOutputDir, // Use correct directory based on mode
    copyPublic,
  });

  const pageRenderer = new PageRenderer({
    outputDir: currentOutputDir,
    pagesDir,
    dataDir,
    locales,
    defaultLocale,
    localesMeta,
    linkRewrite,
    minifyHtml,
  });

  const sitemapGenerator = new SitemapGenerator({
    outputDir: currentOutputDir,
    siteUrl,
    locales,
  });

  const notFoundGenerator = new NotFoundGenerator({
    outputDir: currentOutputDir,
    pagesDir,
    dataDir,
    locales,
    defaultLocale,
    localesMeta,
    minifyHtml,
  });

  const webmanifestGenerator = new WebmanifestGenerator({
    outputDir: currentOutputDir,
    locales,
    defaultLocale,
    localesMeta,
  });

  const rootRedirectGenerator = new RootRedirectGenerator({
    outputDir: currentOutputDir,
    locales,
    defaultLocale,
    minifyHtml,
  });

  // Cleanup function for development
  function cleanupDevDirectory() {
    if (!isProduction && existsSync(devOutputDir)) {
      try {
        rmSync(devOutputDir, { recursive: true, force: true });
        console.log(`🧹 Cleaned up ${devOutputDir} directory`);
      } catch (error) {
        console.warn(`⚠️  Could not clean up ${devOutputDir}:`, error.message);
      }
    }
  }

  // Setup cleanup on process exit
  function setupCleanup() {
    const cleanup = () => {
      cleanupDevDirectory();
      process.exit(0);
    };

    // Handle various exit signals
    process.on("SIGINT", cleanup); // Ctrl+C
    process.on("SIGTERM", cleanup); // Termination signal
    process.on("exit", cleanupDevDirectory); // Process exit
  }

  // Configure Eta. Single `views` root (srcDir) so templates can reference
  // partials/layouts/pages with absolute paths like `/partials/head`,
  // `/layouts/main`. autoEscape on by default; templates use `<%~` to
  // explicitly opt into raw (unescaped) output. cache off in dev so the
  // watcher needs no per-file invalidation; configResolved turns it on for
  // production builds.
  const eta = new Eta({
    views: srcDir,
    useWith: true,
    autoEscape: true,
    cache: false,
  });

  // Helpers exposed to every template render. With useWith: true, these are
  // available as bare identifiers inside templates (e.g. `<%= t('foo') %>`,
  // `<%~ inline_asset('/x.css') %>`). Helpers that need plugin state
  // (manifest, currentOutputDir) close over it here; helpers that need
  // per-render state (t) are added on top of these in page-renderer.
  const manifest = assetProcessor.getManifest();
  const inlined = new Set(); // Assets that inline_asset() put in a page

  const MIME_TYPES = {
    ".webp": "image/webp",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".avif": "image/avif",
    ".svg": "image/svg+xml",
    ".ico": "image/x-icon",
    ".woff": "font/woff",
    ".woff2": "font/woff2",
    ".ttf": "font/ttf",
    ".otf": "font/otf",
    ".css": "text/css",
    ".js": "text/javascript",
    ".mjs": "text/javascript",
    ".html": "text/html",
    ".txt": "text/plain",
    ".json": "application/json",
    ".map": "application/json",
    ".webmanifest": "application/manifest+json",
    ".xml": "application/xml",
    ".pdf": "application/pdf",
    ".mp4": "video/mp4",
    ".webm": "video/webm",
  };

  const globals = {
    asset: (logicalPath) => manifest[logicalPath] || logicalPath,
    manifest,

    // Inline a processed (minified, hashed) asset directly into the document
    // — useful for critical CSS, tiny JS shims. Use with `<%~` in templates.
    inline_asset: (logicalPath) => {
      const physical = manifest[logicalPath] || logicalPath;
      const fsPath = join(currentOutputDir, physical.replace(/^\//, ""));
      inlined.add(physical);
      try {
        return readFileSync(fsPath, "utf8");
      } catch (err) {
        console.warn(`inline_asset: could not read ${fsPath}: ${err.message}`);
        return "";
      }
    },

    // Inline an asset as a data: URI — embeds small images so the LCP
    // arrives in the first network round-trip alongside the document. SVG
    // is URL-encoded (smaller than base64), everything else is base64.
    // Use with `<%~` in templates.
    data_uri: (logicalPath) => {
      const physical = manifest[logicalPath] || logicalPath;
      const fsPath = join(currentOutputDir, physical.replace(/^\//, ""));
      try {
        const buf = readFileSync(fsPath);
        const ext = extname(fsPath).toLowerCase();
        const mime = MIME_TYPES[ext] || "application/octet-stream";
        if (ext === ".svg") {
          const encoded = encodeURIComponent(buf.toString("utf-8"))
            .replace(/'/g, "%27")
            .replace(/"/g, "%22");
          return `data:${mime};utf8,${encoded}`;
        }
        return `data:${mime};base64,${buf.toString("base64")}`;
      } catch (err) {
        console.warn(`data_uri: could not read ${fsPath}: ${err.message}`);
        return "";
      }
    },

    siteUrl,

    // Eleventy-style URL helpers — now plain functions instead of filters,
    // called as `<%= url('foo') %>`, `<%= absoluteUrl(currentPage, base) %>`.
    locale_url: (p, l) => `/${l}${p.startsWith("/") ? "" : "/"}${p}`,
    eq: (a, b) => a === b,
    url: (p) => {
      if (!p) return "/";
      if (p.startsWith("http") || p.startsWith("/")) return p;
      return "/" + p;
    },
    absoluteUrl: (path, baseUrl) => {
      if (!path) return baseUrl || "";
      if (!baseUrl) return path;
      if (path.startsWith("http")) return path;
      const cleanBase = baseUrl.replace(/\/$/, "");
      const cleanPath = path.startsWith("/") ? path : "/" + path;
      return cleanBase + cleanPath;
    },
  };

  // Hand the Eta instance + globals to components that render templates.
  pageRenderer.setEta(eta);
  pageRenderer.setGlobals(globals);
  // The optional Eta pass over .md source gets its own instance with
  // autoTrim off: a tag at a line end must keep the newline Markdown needs.
  pageRenderer.setMarkdown(
    new MarkdownRenderer({
      ...markdown,
      etaPass: new Eta({
        views: srcDir,
        useWith: true,
        autoEscape: true,
        cache: false,
        autoTrim: false,
      }),
    }),
  );
  notFoundGenerator.setEta(eta);
  notFoundGenerator.setGlobals(globals);

  // Pages are .eta templates or .md files, with co-located locale variants:
  // page key => { default: "about.md", variants: { fr: "about.fr.md" } }.
  function discoverPages() {
    const byKey = new Map();
    for (const rel of listFiles(pagesDir, [".eta", ".md"])) {
      const { key, locale } = parsePageFile(rel, locales);
      const entry = byKey.get(key) || { default: null, variants: {} };
      const taken = locale ? entry.variants[locale] : entry.default;
      if (taken) {
        throw new Error(`Both ${taken} and ${rel} define page "${key}"`);
      }
      if (locale) entry.variants[locale] = rel;
      else entry.default = rel;
      byKey.set(key, entry);
    }
    return byKey;
  }

  // routes.config.json, plus a route for each .md page it doesn't list:
  // `index` → `/`, `guide/setup` → `/guide/setup`. Listed routes win, so a
  // Markdown page can still get localized paths and titles there.
  function loadRoutes(pages = discoverPages()) {
    const config = loadRoutesConfig(locales);
    const routes = Array.isArray(config.routes) ? [...config.routes] : [];
    const listed = new Set(routes.map((r) => r.key));
    for (const [key, entry] of pages) {
      const file = entry.default || Object.values(entry.variants)[0];
      if (listed.has(key) || !file.endsWith(".md")) continue;
      const path = key === "index" ? "/" : `/${key}`;
      routes.push({ key, path, title: key, hidden: true });
    }
    return { ...config, routes };
  }

  // Images next to pages, copied as-is to where a page at the same relative
  // path lands: `img/a.png` → `<out><basePath>/img/a.png` for each locale.
  function copyPageAssets(routesConfig) {
    for (const rel of listFiles(pagesDir, OPTIMIZABLE_IMAGE_EXTENSIONS, {
      ignoreCase: true,
    })) {
      for (const locale of locales) {
        const dest = join(currentOutputDir, routesConfig.basePath[locale], rel);
        mkdirSync(dirname(dest), { recursive: true });
        copyFileSync(join(pagesDir, rel), dest);
      }
    }
  }

  // What this site keeps in Vite's cache directory. Sites may share one, so
  // the names depend on the output directory.
  const cachePrefix = () =>
    join(cacheDir, `multi-locale-${generateHash(resolve(currentOutputDir))}`);

  // Delete the pages an earlier run emitted that this one did not: removed,
  // renamed or rerouted. Only files the plugin wrote itself are candidates;
  // the list lives in Vite's cache directory, not in the deployed output.
  function removeStalePages(emitted) {
    if (!cacheDir) return;
    const root = resolve(currentOutputDir);
    const listFile = `${cachePrefix()}-pages.json`;
    let previous = [];
    try {
      previous = JSON.parse(readFileSync(listFile, "utf8"));
    } catch {
      // First run, or the cache was cleared: nothing to compare with
    }
    // Some file systems ignore case: About.html may be the new about.html
    const current = new Set(emitted.map((file) => file.toLowerCase()));
    for (const file of previous) {
      const path = resolve(root, file);
      if (
        current.has(file.toLowerCase()) ||
        !path.startsWith(root + sep) ||
        existsSync(join("public", file))
      ) {
        continue;
      }
      rmSync(path, { force: true });
      console.log(`  🗑️  ${file} (page no longer exists)`);
    }
    mkdirSync(cacheDir, { recursive: true });
    writeFileSync(listFile, JSON.stringify(emitted));
  }

  // On a large site, the other cores parse the Markdown, then minify and write
  // the pages. What is left, the templates, can use anything of the site, so it
  // is done here.
  async function renderPages(pages) {
    const { markdown } = pageRenderer;
    const sources = (batch) =>
      batch.map((page) => join(pagesDir, page.relTemplate)).filter((file) => file.endsWith(".md"));
    const large = markdown.readAhead(sources(pages)) >= PARALLEL_SIZE;
    if (!large || availableParallelism() < 2) {
      for (const page of pages) await pageRenderer.renderOne(page);
      return;
    }

    const pool = new WorkerPool();
    try {
      const run = (job, input) => pool.run(job, input);
      const ready = []; // batches of which the Markdown is parsed
      const parsing = new Set();
      for (let i = 0; i < pages.length; i += BATCH) {
        const batch = pages.slice(i, i + BATCH);
        const todo = markdown.unparsed(sources(batch));
        if (todo.length === 0) {
          ready.push(batch);
          continue;
        }
        const parsed = run("parse", {
          sources: todo.map((page) => page.body),
          highlight: markdown.highlight,
          parser: markdown.parser,
        }).then((contents) => {
          contents?.forEach((content, n) => markdown.cache.set(todo[n].key, content));
          parsing.delete(parsed);
          ready.push(batch);
        });
        parsed.catch(() => {}); // seen below, by the race
        parsing.add(parsed);
      }
      const written = [];
      while (ready.length > 0 || parsing.size > 0) {
        await setImmediate(); // lets in what the workers have sent
        if (pool.error) throw pool.error;
        // Nothing to render yet: parse some here, which rendering does
        if (ready.length === 0) pool.take("parse")?.resolve();
        if (ready.length === 0) await Promise.race(parsing);
        const batch = ready.shift();
        if (!batch) continue;
        const htmls = batch.map((page) => pageRenderer.render(page));
        const done = pageRenderer.write(batch, htmls, run);
        done.catch(() => {}); // seen below
        written.push(done);
      }
      // Help with what the workers have not started
      for (let job; (job = pool.take("write")); await setImmediate()) {
        job.resolve(JOBS.write(job.input));
      }
      await Promise.all(written);
    } finally {
      await pool.close();
    }
  }

  // Render the pages that an incremental build can't take from the previous one
  async function renderChangedPages(pages) {
    const { localeData, routesConfig, metaData } = pages[0] ?? {};
    const site = siteKey({
      values: [
        localeData,
        routesConfig,
        metaData,
        manifest,
        assetProcessor.getAssetHashes(),
        markdown.highlight === true && highlighterVersion(),
        pageRenderer.markdown.version,
      ],
      paths: configFiles,
      templates: [[srcDir, [".eta"]]],
      // Files a template may inline, or whose existence matters to links
      files: [
        ["public", null],
        [pagesDir, OPTIMIZABLE_IMAGE_EXTENSIONS],
      ],
    });
    const state = new BuildState(`${cachePrefix()}-state.json`, site);
    const sourceKeys = new Map();
    const output = (page) => join(currentOutputDir, page.file);
    const sourceKey = ({ relTemplate }) => {
      if (!sourceKeys.has(relTemplate)) {
        sourceKeys.set(relTemplate, contentKey(readFileSync(join(pagesDir, relTemplate))));
      }
      return sourceKeys.get(relTemplate);
    };
    const changed = pages.filter(
      (page) => !state.isCurrent(page.file, output(page), sourceKey(page)),
    );
    await renderPages(changed);
    pageRenderer.markdown.cache?.save({ all: changed.length === pages.length });
    for (const page of changed) {
      // A list of pages changes with any of them: made again each time
      if (pageRenderer.listing.has(page)) continue;
      state.wrote(page.file, output(page), sourceKey(page));
    }
    state.save();
    buildState = state;
    return changed.length;
  }

  // The dev server renders a page when it is asked for: starting, or editing a
  // layout, then takes as long on a large site as on a small one.
  let outdatedPages = new Map();
  async function refreshPage(file) {
    let error;
    await enqueue(async () => {
      if (rebuildError) throw (error = rebuildError);
      const page = outdatedPages.get(file);
      if (!page) return;
      // Still outdated when this fails: the next request tries again
      await pageRenderer.renderOne(page).catch((err) => {
        throw (error = err);
      });
      outdatedPages.delete(file);
    }, false);
    if (error) {
      showsError = true;
      throw error; // Vite answers with its error overlay
    }
  }

  // What stopped the last rebuild: a routes or data file that is not valid
  let rebuildError = null;
  // Whether a browser may be on Vite's error page, which only knows how to
  // reload
  let showsError = false;

  // Generate all pages for all locales. In development, only find out which
  // there are.
  async function generatePages() {
    inlined.clear(); // Known again as the pages are rendered
    const localeData = loadLocaleData(locales, dataDir);
    const byBase = discoverPages();
    const routesConfig = loadRoutes(byBase);
    currentRoutes = routesConfig;
    const metaData = loadMetaData(dataDir);

    console.log(`🌍 Generating pages for locales: ${locales.join(", ")}`);

    // Update all components with current state
    const assetHashes = assetProcessor.getAssetHashes();
    pageRenderer.setAssetHashes(assetHashes);
    notFoundGenerator.setAssetHashes(assetHashes);

    // Every page, by the file it goes to
    const pages = new Map();
    for (const [pageKey, entry] of byBase) {
      for (const locale of locales) {
        const relTemplate = entry.variants[locale] || entry.default; // fallback
        if (!relTemplate) continue; // no default: skip
        const file = pageRenderer.pageFile(pageKey, locale, routesConfig);
        if (!file) continue;
        pages.set(file, {
          relTemplate,
          pageKey,
          file,
          locale,
          localeData,
          routesConfig,
          metaData,
        });
      }
    }
    pageRenderer.setPages([...pages.values()]);
    let note = "";
    if (!isProduction) {
      outdatedPages = pages;
      note = ", rendered when opened";
    } else if (incremental && cacheDir) {
      const rendered = await renderChangedPages([...pages.values()]);
      note = `, ${pages.size - rendered} unchanged`;
    } else {
      await renderPages([...pages.values()]);
      pageRenderer.markdown.cache?.save({ all: true });
    }
    console.log(`  ✓ ${pages.size} pages${note}`);

    // Before the generators below, which may write to the same paths
    removeStalePages([...pages.keys()]);
    copyPageAssets(routesConfig);

    if (emitRootRedirect) {
      await rootRedirectGenerator.generateRootRedirect(routesConfig);
    }

    // Generate sitemaps if enabled
    if (emitSitemaps) {
      sitemapGenerator.buildSitemaps(routesConfig);
    }

    // Generate 404 pages if enabled
    if (emit404s) {
      await notFoundGenerator.write404s(routesConfig);
    }

    // Generate localized webmanifests if enabled
    if (emitWebmanifest) {
      await webmanifestGenerator.generateWebManifests(routesConfig, localeData);
    }
  }

  const isInside = (dir, file) => resolve(file).startsWith(resolve(dir) + sep);

  // Whether a file feeds the site: pages (and the images next to them),
  // layouts, partials, locale data and assets.
  function isSource(file) {
    const ext = extname(file).toLowerCase();
    const isImage = OPTIMIZABLE_IMAGE_EXTENSIONS.includes(ext);
    return (
      (isInside(pagesDir, file) && (ext === ".eta" || ext === ".md" || isImage)) ||
      (isInside(layoutsDir, file) && ext === ".eta") ||
      (isInside(partialsDir, file) && ext === ".eta") ||
      (isInside(dataDir, file) && ext === ".json") ||
      isInside(`${srcDir}/assets`, file)
    );
  }

  // Rebuilds run one at a time, in order: if two overlapped, the older one
  // could write its pages last. A failed one, such as on a JSON file that is
  // invalid while being edited, keeps the last pages and the server running.
  let rebuilds = Promise.resolve();
  function enqueue(rebuild, logErrors = true) {
    rebuilds = rebuilds.then(rebuild).catch((err) => {
      if (logErrors) console.error(`  ✗ ${err.message}`);
    });
    return rebuilds;
  }

  // Incremental rebuilds in development, on Vite's own file watcher. It
  // already watches the root; the directories may be configured outside it.
  function setupWatcher({ watcher }) {
    // Vite reloads the browser when an .html file changes, which would be once
    // more for every page opened
    watcher.unwatch(resolve(devOutputDir));
    watcher.add(
      [pagesDir, layoutsDir, partialsDir, dataDir, `${srcDir}/assets`].map((dir) => resolve(dir)),
    );

    // Routes decide where every page goes
    const routesFile = resolve("routes.config.json");
    watcher.add(routesFile);

    // After an edit to CSS alone, the browser can replace the stylesheets and
    // keep the page as it is. "inlined" when a page has one of them inline too.
    const readStyles = () => {
      const dir = join(currentOutputDir, "assets/styles");
      return new Map(
        listFiles(dir, [".css"]).map((file) => [
          `/assets/styles/${file}`,
          readFileSync(join(dir, file), "utf8"),
        ]),
      );
    };
    const swapStyles = async () => {
      const before = readStyles();
      await assetProcessor.processAssets();
      const after = readStyles();
      const edited = [...after.keys()].filter((path) => after.get(path) !== before.get(path));
      const timestamp = Date.now();
      server.ws.send({
        type: "update",
        updates: edited.map((path) => ({
          type: "css-update",
          path,
          acceptedPath: path,
          timestamp,
        })),
      });
      return edited.some((path) => inlined.has(path)) ? "inlined" : "swapped";
    };

    // Changes that come together, such as switching to another branch, make
    // one rebuild.
    let changes = new Map();
    const rebuild = async () => {
      const files = [...changes.keys()];
      const onlyStyles = [...changes].every(
        ([file, event]) =>
          event === "change" && isInside(`${srcDir}/assets/css`, file) && file.endsWith(".css"),
      );
      for (const [file, event] of changes) {
        console.log(`${EVENT_LABELS[event]}: ${relative(process.cwd(), file)}`);
      }
      changes = new Map();
      try {
        await apply(files, onlyStyles);
        rebuildError = null;
      } catch (err) {
        rebuildError = err;
        showsError = true;
        const { message, stack, id } = err;
        server.ws.send({ type: "error", err: { message, stack, id, plugin: "multi-locale" } });
        throw err;
      }
    };
    const apply = async (files, onlyStyles) => {
      const styles = onlyStyles && !rebuildError ? await swapStyles() : "";
      if (styles === "swapped") return;
      const hasAssets = files.some((file) => isInside(`${srcDir}/assets`, file));
      if (hasAssets && !styles) await assetProcessor.processAssets();
      await generatePages();
      // An asset can change without the pages that use it. For the rest, each
      // tab finds out by itself what is new: see client/dev-client.js.
      const isImage = (file) => OPTIMIZABLE_IMAGE_EXTENSIONS.includes(extname(file).toLowerCase());
      if (showsError || (hasAssets && !styles) || files.some(isImage)) {
        server.ws.send({ type: "full-reload" });
      } else {
        server.ws.send({ type: "custom", event: "multi-locale:update" });
      }
      showsError = false;
    };
    const changed = (file, event) => {
      if (changes.size === 0) enqueue(rebuild);
      changes.set(file, event);
    };

    const version = (file) => {
      const stats = statSync(file, { throwIfNoEntry: false });
      return stats && `${stats.mtimeMs} ${stats.size}`;
    };
    for (const event of Object.keys(EVENT_LABELS)) {
      // Vite reports absolute paths, for every file under its root
      watcher.on(event, (file) => {
        if (!isSource(file) && resolve(file) !== routesFile) return;
        const before = version(file);
        changed(file, event);
        // The file may still be being written, and the watcher ignores what
        // happens to it in the next 50 ms: look again after that.
        setTimeout(() => {
          if (version(file) !== before) changed(file, event);
        }, 60).unref();
      });
    }
  }

  // A request path mapped to an existing file inside the output dir; null
  // when it can't be decoded or resolves anywhere else, so the request
  // falls through instead of reading arbitrary files.
  function outputFile(urlPath) {
    const root = resolve(currentOutputDir);
    let decoded;
    try {
      decoded = decodeURIComponent(urlPath);
    } catch {
      return null;
    }
    // Node's fs throws on a null byte instead of reporting a missing file
    if (decoded.includes("\0")) return null;
    const file = resolve(root, `.${decoded}`);
    if (!file.startsWith(root + sep)) return null;
    return statSync(file, { throwIfNoEntry: false })?.isFile() ? file : null;
  }

  // HTML goes out as a string, which the dev server's Vite client injection
  // looks for; everything else as bytes, with the type of its extension.
  function sendFile(res, file) {
    const type = MIME_TYPES[extname(file).toLowerCase()] || "application/octet-stream";
    res.setHeader("Content-Type", type);
    // Otherwise a reload after an edit shows the old stylesheet or script
    if (!isProduction) res.setHeader("Cache-Control", "no-store");
    res.end(readFileSync(file, type === "text/html" ? "utf8" : undefined));
  }

  // Locale routing and asset serving, shared by the dev and preview
  // servers so a routing change cannot miss one of them.
  function routeMiddleware(req, res, next) {
    serve(req, res, next).catch(next);
  }

  async function serve(req, res, next) {
    const urlPath = req.url.split("?")[0];
    if (urlPath === CLIENT_URL && !isProduction) {
      return sendFile(res, fileURLToPath(new URL("./client/dev-client.js", import.meta.url)));
    }
    await rebuilds; // one may be under way: answer with its result

    // Serve shared assets from /assets/ - prevent locale prefixing
    if (urlPath.startsWith("/assets/")) {
      const file = outputFile(urlPath);
      if (file) {
        // Built names change with the content. Development ones don't: see sendFile
        if (isProduction) res.setHeader("Cache-Control", "public, max-age=31536000");
        return sendFile(res, file);
      }
    }

    // Images copied next to the pages sit under a locale's basePath,
    // possibly "": serve them before the locale fallback claims them.
    const ext = extname(urlPath).toLowerCase();
    if (OPTIMIZABLE_IMAGE_EXTENSIONS.includes(ext)) {
      const file = outputFile(urlPath);
      if (file) return sendFile(res, file);
    }

    // The root redirect, or a page routed to /. A single locale on a
    // prefixed basePath has neither: the request falls through.
    if (urlPath === "/" || urlPath === "/index.html") {
      await refreshPage("index.html");
      const file = outputFile("/index.html");
      if (file) return sendFile(res, file);
    }

    // Load routes configuration for URL matching
    const routesConfig = (currentRoutes ??= loadRoutes());

    // Pages are emitted as .html, and links may or may not say so: compare
    // without the extension or a trailing slash.
    const bare = (path) => path.replace(/\/$/, "").replace(/\.html$/, "");

    // Try to match the URL to a route in any locale
    for (const locale of locales) {
      for (const route of routesConfig.routes) {
        const routePath = getRoutePath(route.key, locale, routesConfig);
        if (!routePath || bare(routePath) !== bare(urlPath)) continue;

        const filePath = pageRenderer.pageFile(route.key, locale, routesConfig);
        await refreshPage(filePath);
        const fullPath = join(currentOutputDir, filePath);
        if (existsSync(fullPath)) return sendFile(res, fullPath);
      }
    }

    // Any other file under a locale's folder (webmanifest, 404 page, …)
    const locale = locales.find((l) => urlPath.startsWith(`/${l}/`));
    if (locale) {
      const file = outputFile(urlPath === `/${locale}/` ? `${urlPath}index.html` : urlPath);
      if (file) return sendFile(res, file);
    }

    next();
  }

  return {
    name: "multi-locale",

    // The site is a set of pages: an unknown URL is a 404. By default, Vite
    // takes it for a route of a single-page app and answers with index.html.
    config(config) {
      const settings = config.appType ? {} : { appType: "mpa" };
      const { root = ".", publicDir, build = {} } = config;
      const input = build.rollupOptions?.input ?? build.rolldownOptions?.input;
      if (input || build.lib || existsSync(join(root, "index.html"))) return settings;
      // Nothing for Vite itself to build: give it an empty entry, and leave
      // the output and the public files to this plugin
      return {
        ...settings,
        ...(publicDir === undefined && { publicDir: false }),
        build: {
          ...(build.outDir === undefined && { outDir: outputDir }),
          ...(build.emptyOutDir === undefined && { emptyOutDir: false }),
          rollupOptions: { input: EMPTY_ENTRY },
        },
      };
    },

    resolveId: (id) => (id === EMPTY_ENTRY ? id : undefined),
    load: (id) => (id === EMPTY_ENTRY ? "" : undefined),

    configResolved(config) {
      // Detect production mode using config.mode
      // In Vite:
      // - dev: command='serve', mode='development'
      // - preview: command='serve', mode='production'
      // - build: command='build', mode='production'
      isProduction = config.mode === "production";
      cacheDir = config.cacheDir;
      configFiles = [config.configFile, ...(config.configFileDependencies ?? [])].filter(
        (file) => file && existsSync(file),
      );
      // Without it every include() re-reads and recompiles its partial on
      // every page: a nav partial cost ~0.1 s per build on 387 pages.
      eta.configure({ cache: isProduction });

      // Set output directory based on mode
      currentOutputDir = isProduction ? outputDir : devOutputDir;

      // Update all components with the correct output directory
      assetProcessor.outputDir = currentOutputDir;
      pageRenderer.outputDir = currentOutputDir;
      sitemapGenerator.outputDir = currentOutputDir;
      notFoundGenerator.outputDir = currentOutputDir;
      webmanifestGenerator.outputDir = currentOutputDir;
      rootRedirectGenerator.outputDir = currentOutputDir;

      // Update production state in all components
      assetProcessor.setProduction(isProduction);
      pageRenderer.setProduction(isProduction);
      notFoundGenerator.setProduction(isProduction);
      rootRedirectGenerator.setProduction(isProduction);

      console.log(
        `📁 Using output directory: ${currentOutputDir} (${isProduction ? "production" : "development"})`,
      );

      // Update paths based on Vite config
      if (config.root) {
        // Adjust paths to be relative to Vite root
      }
    },

    configureServer(devServer) {
      isServing = true;
      server = devServer;
      assertRequiredDirs();

      // Setup cleanup for development mode
      if (!isProduction) {
        setupCleanup();
      }

      // Generate initial pages and assets (async)
      enqueue(async () => {
        try {
          await assetProcessor.processAssets();
          await generatePages();
        } catch (err) {
          rebuildError = err;
          throw err;
        }
      });

      // Setup file watcher
      setupWatcher(devServer);

      // Cleanup on server close
      devServer.httpServer?.on("close", () => {
        cleanupDevDirectory();
      });

      // Add HMR middleware to inject Vite client script into HTML responses
      devServer.middlewares.use((req, res, next) => {
        // Store original res.end to intercept HTML responses
        const originalEnd = res.end.bind(res);

        res.end = function (chunk, encoding) {
          // Only process HTML content in development
          if (
            !isProduction &&
            res.getHeader("Content-Type")?.includes("text/html") &&
            chunk &&
            typeof chunk === "string"
          ) {
            // Inject Vite client script if not already present
            if (!chunk.includes("/@vite/client")) {
              chunk = chunk.replace(
                /<head>/i,
                `<head>\n  <script type="module" src="/@vite/client"></script>` +
                  `<script type="module" src="${CLIENT_URL}"></script>`,
              );
            }
          }

          originalEnd(chunk, encoding);
        };

        next();
      });

      // Custom middleware for locale routing and asset serving
      devServer.middlewares.use(routeMiddleware);
    },

    configurePreviewServer(previewServer) {
      previewServer.middlewares.use(routeMiddleware);
    },

    async buildStart() {
      if (!isServing) {
        assertRequiredDirs();
        console.log("🏗️  Building multi-locale site...");
        // Ensure output directory exists and is clean
        if (!existsSync(currentOutputDir)) {
          mkdirSync(currentOutputDir, { recursive: true });
        }
        if (isProduction && cacheDir) {
          assetProcessor.imageCacheDir = `${cachePrefix()}-images`;
          pageRenderer.markdown.openCache(`${cachePrefix()}-markdown.json`);
        }
        siteChecks?.clear();
        pageRenderer.checks = isProduction ? siteChecks : null;
        // Process assets for both dev and production
        await assetProcessor.processAssets();
        await generatePages();
      }
    },

    generateBundle(options, bundle) {
      // Clear the bundle since we don't need JS files for this static site
      for (const fileName of Object.keys(bundle)) {
        delete bundle[fileName];
      }
      console.log("📦 Multi-locale pages generated");
    },

    // Hook into the writeBundle to ensure our static files are copied to final output
    async writeBundle() {
      if (isProduction) {
        console.log("✅ Multi-locale build complete!");
        built = true;
      }
    },

    // Last, as other plugins may add files that pages link to
    closeBundle: {
      order: "post",
      sequential: true,
      handler() {
        if (!built || !siteChecks) return;
        built = false;
        const { problems, pages } = siteChecks.find({ dir: currentOutputDir, dataDir });
        if (problems.length === 0) return;
        if (buildState) {
          // So that the next build finds them too
          for (const page of pages) buildState.forget(page.file);
          buildState.save();
        }
        if (checks === "error") throw new Error(formatProblems(problems));
        console.warn(`⚠️  ${formatProblems(problems)}`);
      },
    },
  };
}

// Export a helper function to create the plugin with common defaults
export function createMultiLocalePlugin(userOptions = {}) {
  return multiLocalePlugin(userOptions);
}
