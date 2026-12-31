import { mkdirSync, existsSync, statSync } from "fs";
import { writeFile } from "fs/promises";
import { join, dirname } from "path";
import { minifyHtml } from "./minify-html.js";
import {
  getRoute,
  getRoutePath,
  getPageKey,
  getAllRoutePaths,
  makeTranslator,
  getLocalizedUrl,
  rewriteLinksWithRoutes,
  getRouteProperty,
} from "../utils/locale-utils.js";

export class PageRenderer {
  constructor(options = {}) {
    this.outputDir = options.outputDir || "dist";
    this.pagesDir = options.pagesDir || "src/pages";
    this.dataDir = options.dataDir || "src/data";
    this.locales = options.locales || ["en", "fr"];
    this.defaultLocale = options.defaultLocale || "en";
    this.localesMeta = options.localesMeta || {};
    this.linkRewrite = options.linkRewrite || "safety-net";
    this.minifyHtml = options.minifyHtml ?? true;
    this.eta = options.eta; // Eta instance
    this.globals = options.globals || {}; // Template helpers spread into every render
    this.markdown = options.markdown; // MarkdownRenderer for .md pages
    this.isProduction = false;
    this.assetHashes = {};
    this.fileMTime = new Map();
  }

  setProduction(isProduction) {
    this.isProduction = isProduction;
  }

  setEta(eta) {
    this.eta = eta;
  }

  setGlobals(globals) {
    this.globals = globals;
  }

  setMarkdown(markdown) {
    this.markdown = markdown;
  }

  setAssetHashes(assetHashes) {
    this.assetHashes = assetHashes;
  }

  // Check if file is stale for incremental rebuilds
  isStale(file) {
    if (!existsSync(file)) return false;
    const m = statSync(file).mtimeMs;
    const prev = this.fileMTime.get(file);
    this.fileMTime.set(file, m);
    return prev !== m;
  }

  // Navigation items of a locale: the routes that are not hidden. The same for
  // all its pages, so built once per routes configuration.
  navigation(locale, routesConfig) {
    if (this.navigationFor !== routesConfig) {
      this.navigationFor = routesConfig;
      this.navigations = new Map();
    }
    let navigation = this.navigations.get(locale);
    if (!navigation) {
      const navItems = (routesConfig.routes || [])
        .filter((route) => !getRouteProperty(route, "hidden", locale))
        .map((route) => ({
          ...route,
          path: getRoutePath(route.key, locale, routesConfig),
          title: getRouteProperty(route, "title", locale),
          themeColor: getRouteProperty(route, "themeColor", locale),
          anchors: getRouteProperty(route, "anchors", locale),
        }));
      const navItemsMap = Object.fromEntries(navItems.map((i) => [i.key, i]));
      navigation = { navItems, navItemsMap };
      this.navigations.set(locale, navigation);
    }
    return navigation;
  }

  // Render one page for a specific locale. Returns the path of its file in
  // the output directory, or undefined when the page has no route.
  async renderOne({
    relTemplate,
    baseRel,
    pageKey: key, // preferred over baseRel; set by the plugin's discovery
    locale,
    localeData,
    routesConfig,
    metaData,
  }) {
    const templateName = "pages/" + relTemplate;
    const pageKey = key ?? getPageKey(baseRel);

    // Get the route path for this page and locale
    const routePath = getRoutePath(pageKey, locale, routesConfig);
    if (!routePath) {
      const message = `No route found for page key "${pageKey}" in locale "${locale}"`;
      // A production build must not ship without this page; the dev server
      // keeps running so the author can add the route.
      if (this.isProduction) {
        throw new Error(
          `${message}: add a route for it (or a path for this locale) to routes.config.json`,
        );
      }
      console.warn(message);
      return;
    }

    // Get route data to access theme color
    const currentRoute = getRoute(pageKey, routesConfig);
    // Use getRouteProperty to handle both primitive and object values
    const themeColor = currentRoute
      ? getRouteProperty(currentRoute, "themeColor", locale)
      : undefined;

    // Convert route path to file path (remove leading slash, ensure .html extension)
    let filePath = routePath.replace(/^\//, "").replace(/\/$/, "");
    if (!filePath) filePath = "index";

    // For index routes, place them in the locale directory structure
    if (this.locales.includes(filePath)) {
      filePath = filePath + "/index";
    }

    if (!filePath.endsWith(".html")) filePath += ".html";

    // Get all route paths for this page across locales for navigation
    const allRoutePaths = getAllRoutePaths(pageKey, routesConfig);

    // Include all configured locales in alternates for navigation
    const alternates = [...this.locales];
    const meta = this.localesMeta[locale] || {};

    // Create translator for this locale
    const translator = makeTranslator(localeData, locale, this.defaultLocale);

    try {
      const { navItems, navItemsMap } = this.navigation(locale, routesConfig);

      const data = {
        ...this.globals, // inline_asset, data_uri, asset, manifest, url, absoluteUrl, ...
        locale,
        locales: this.locales,
        alternates, // for hreflang UI
        defaultLocale: this.defaultLocale,
        rtl: meta.rtl || ["ar", "he", "fa", "ur"].includes(locale),
        isProduction: this.isProduction, // Add production flag for template
        ...this.assetHashes, // Add asset hashes (cssHash, jsHash, imgHash)
        t: translator, // Function access: t("homepage.title")
        // Also provide object access for backward compatibility
        ...Object.fromEntries(
          Object.entries(localeData[locale] || localeData[this.defaultLocale] || {}),
        ),
        navItems, // Navigation items from routes config
        navItemsMap, // Navigation items map for easy access by key
        meta: metaData, // Meta data from meta.json
        currentPage: routePath,
        themeColor, // Page-specific theme color
        page: {
          slug: pageKey,
          key: pageKey,
          path: routePath,
          url: routePath, // Add url property for templates that expect it
          routes: allRoutePaths, // All localized paths for this page
        },
        // Add eleventy-like object for compatibility
        eleventy: {
          generator: "Multi-locale Static Site Generator v1.0",
        },
        isCurrentLocale: (l) => l === locale,
        getLocalizedUrl: (pageKeyOrPath, targetLocale = locale) =>
          getLocalizedUrl(pageKeyOrPath, targetLocale, this.locales, routesConfig),
        // Helper function to get route for a specific page key and locale
        getRouteUrl: (pageKey, targetLocale = locale) => {
          return getRoutePath(pageKey, targetLocale, routesConfig) || "#";
        },
      };

      let html = relTemplate.endsWith(".md")
        ? this.markdown.render(join(this.pagesDir, relTemplate), data, this.eta)
        : this.eta.render(templateName, data);

      // Update link rewriting to be aware of routes
      html = rewriteLinksWithRoutes(html, locale, routesConfig, this.linkRewrite, pageKey, (path) =>
        statSync(join("public", path), { throwIfNoEntry: false })?.isFile(),
      );

      // Minify HTML in production
      if (this.isProduction && this.minifyHtml) {
        html = minifyHtml(html);
      }

      const outputFile = join(this.outputDir, filePath);
      // Everything above is synchronous: callers can render the next page
      // while this one is being written.
      try {
        await writeFile(outputFile, html);
      } catch (err) {
        if (err.code !== "ENOENT") throw err;
        // The first page of its folder
        mkdirSync(dirname(outputFile), { recursive: true });
        await writeFile(outputFile, html);
      }
      if (!this.isProduction) console.log(`  ✓ ${routePath} → ${filePath}`);
    } catch (err) {
      // A production build must not ship with a page silently missing; the
      // dev server keeps running so the author can fix the template.
      if (this.isProduction) {
        throw new Error(`Error rendering ${routePath}: ${err.message}`, {
          cause: err,
        });
      }
      console.error(`  ✗ Error rendering ${routePath}:`, err.message);
    }
    return filePath;
  }

  // Rebuild specific base page for incremental builds
  async rebuildBase(base, localeData, routesConfig, metaData, byBaseMap) {
    // `base` is the page key (no extension) the plugin's discovery uses.
    const entry = byBaseMap.get(base);
    if (entry) {
      for (const locale of this.locales) {
        const relTemplate = entry.variants[locale] || entry.default;
        if (!relTemplate) continue;
        await this.renderOne({
          relTemplate,
          pageKey: base,
          locale,
          localeData,
          routesConfig,
          metaData,
        });
      }
    }
  }
}
