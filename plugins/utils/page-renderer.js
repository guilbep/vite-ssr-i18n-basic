import { statSync } from "fs";
import { join } from "path";
import { JOBS } from "./page-jobs.js";
import {
  getRoute,
  getRoutePath,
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
    this.checks = null; // SiteChecks, during a build that has them
    this.isProduction = false;
    this.assetHashes = {};
    this.setPages([]);
  }

  // Every page of the site, for pagesIn()
  setPages(pages) {
    this.pages = pages;
    this.lists = new Map(); // "locale folder" => what pagesIn() returned
    this.listing = new Set(); // pages that use pagesIn(): they depend on others
  }

  // The Markdown pages in a folder of pagesDir: newest first by the `date` of
  // their frontmatter, then those without one, by name
  pagesIn(folder, locale) {
    const prefix = `${folder.replace(/^\/|\/$/g, "")}/`;
    const name = `${locale} ${prefix}`;
    if (!this.lists.has(name)) {
      const time = ({ frontmatter }) => new Date(frontmatter.date ?? NaN).getTime() || -Infinity;
      const list = this.pages
        .filter(
          (page) =>
            page.locale === locale &&
            page.relTemplate.endsWith(".md") &&
            (prefix === "/" || page.pageKey.startsWith(prefix)),
        )
        .map((page) => ({
          key: page.pageKey,
          path: this.routeOf(page),
          ...this.markdown.summary(join(this.pagesDir, page.relTemplate), page.pageKey),
        }));
      list.sort((a, b) => {
        const [ta, tb] = [time(a), time(b)];
        return ta === tb ? 0 : tb - ta;
      });
      this.lists.set(name, list);
    }
    return [...this.lists.get(name)]; // a template may sort it its own way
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

  // Path of a page's file in the output directory, or undefined when the page
  // has no route in this locale.
  pageFile(pageKey, locale, routesConfig) {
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
      return undefined;
    }
    let filePath = routePath.replace(/^\//, "").replace(/\/$/, "");
    if (!filePath) filePath = "index";
    // For index routes, place them in the locale directory structure
    if (this.locales.includes(filePath)) filePath += "/index";
    return filePath.endsWith(".html") ? filePath : `${filePath}.html`;
  }

  // The HTML of one page for a specific locale
  render(page) {
    const { relTemplate, pageKey, locale, localeData, routesConfig, metaData } = page;
    const templateName = "pages/" + relTemplate;
    const routePath = getRoutePath(pageKey, locale, routesConfig);

    // Get route data to access theme color
    const currentRoute = getRoute(pageKey, routesConfig);
    // Use getRouteProperty to handle both primitive and object values
    const themeColor = currentRoute
      ? getRouteProperty(currentRoute, "themeColor", locale)
      : undefined;

    // Get all route paths for this page across locales for navigation
    const allRoutePaths = getAllRoutePaths(pageKey, routesConfig);

    // Include all configured locales in alternates for navigation
    const alternates = [...this.locales];
    const meta = this.localesMeta[locale] || {};

    // Create translator for this locale
    const translator = makeTranslator(
      localeData,
      locale,
      this.defaultLocale,
      this.checks && ((key, shown) => this.checks.missingTranslation(page, key, shown)),
    );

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
        pagesIn: (folder) => {
          this.listing.add(page);
          return this.pagesIn(folder, locale);
        },
      };

      let html = relTemplate.endsWith(".md")
        ? this.markdown.render(join(this.pagesDir, relTemplate), data, this.eta)
        : this.eta.render(templateName, data);

      // Update link rewriting to be aware of routes
      html = rewriteLinksWithRoutes(
        html,
        locale,
        routesConfig,
        this.linkRewrite,
        pageKey,
        (path) => statSync(join("public", path), { throwIfNoEntry: false })?.isFile(),
        this.checks ? (url, link) => this.checks.link(page, url, link) : undefined,
      );

      return html;
    } catch (err) {
      throw this.pageError(page, err);
    }
  }

  // Render one page for a specific locale and write it
  async renderOne(page) {
    await this.write([page], [this.render(page)]);
    if (!this.isProduction) console.log(`  ✓ ${this.routeOf(page)} → ${page.file}`);
  }

  // Write rendered pages, by default on this thread
  async write(pages, htmls, run = (job, input) => JOBS[job](input)) {
    const errors = await run("write", {
      pages: pages.map(({ file }, i) => ({ file: join(this.outputDir, file), html: htmls[i] })),
      minify: this.isProduction && this.minifyHtml,
    });
    const failed = errors.findIndex(Boolean);
    if (failed !== -1) throw this.pageError(pages[failed], new Error(errors[failed]));
  }

  routeOf({ pageKey, locale, routesConfig }) {
    return getRoutePath(pageKey, locale, routesConfig);
  }

  // Stops a build; the dev server shows it instead of the page
  pageError(page, err) {
    const error = new Error(`Error rendering ${this.routeOf(page)}: ${err.message}`, {
      cause: err,
    });
    error.id = join(this.pagesDir, page.relTemplate); // where Vite's overlay links to
    error.plugin = "multi-locale";
    return error;
  }
}
