import { readFileSync } from "fs";
import { createHash } from "crypto";
import { posix, resolve } from "path";

// Locale regex for co-located variants
export const LOCALE_RE = /\.([a-z]{2})\.eta$/;

// Lookup tables over the routes, built once per configuration. Each page does
// several lookups: scanning the list each time would make a build quadratic
// in the number of pages.
const indexes = new WeakMap();
function indexOf(routesConfig) {
  let index = indexes.get(routesConfig);
  if (!index) {
    index = { byKey: new Map(), keyByPath: new Map() };
    indexes.set(routesConfig, index); // first: getRoutePath below uses byKey
    for (const route of routesConfig.routes || []) {
      if (!index.byKey.has(route.key)) index.byKey.set(route.key, route);
    }
    for (const key of index.byKey.keys()) {
      for (const locale of Object.keys(routesConfig.basePath || {})) {
        const path = getRoutePath(key, locale, routesConfig);
        if (path && !index.keyByPath.has(barePath(path))) {
          index.keyByPath.set(barePath(path), key);
        }
      }
    }
  }
  return index;
}

// Links to a page may end in .html or a slash, or in neither
const barePath = (path) => path.replace(/\/$/, "").replace(/\.html$/, "");

export function getRoute(pageKey, routesConfig) {
  return indexOf(routesConfig).byKey.get(pageKey);
}

// Helper function to get route path for a page key and locale
export function getRoutePath(pageKey, locale, routesConfig) {
  const route = getRoute(pageKey, routesConfig);

  if (!route) return null;

  // Handle path - could be string or object with locale keys
  if (typeof route.path === "string") {
    // Use default path for all locales
    return `${routesConfig.basePath[locale]}${route.path}`;
  } else if (typeof route.path === "object" && route.path[locale]) {
    // Use locale-specific path
    return `${routesConfig.basePath[locale]}${route.path[locale]}`;
  }

  return null;
}

// Helper function to get page key from filename
export function getPageKey(filename) {
  // Remove extension and locale suffix
  const base = filename.replace(/\.(eta|md)$/, "").replace(/\.[a-z]{2}$/, "");
  return base;
}

// Page file (relative to pagesDir) → page key and locale variant.
// `about.fr.md` is the `fr` variant of `about` only when `fr` is a
// configured locale; otherwise `about.fr` is a page key of its own.
export function parsePageFile(rel, locales) {
  const stem = rel.replace(/\.(eta|md)$/, "");
  const locale = locales.find((l) => stem.endsWith(`.${l}`)) ?? null;
  return { key: locale ? stem.slice(0, -locale.length - 1) : stem, locale };
}

// URL of a page in another locale, from its key or its path in any locale:
// `about` or `/en/about` → `/fr/a-propos`. For a path that is not a route,
// only the locale it starts with is replaced.
export function getLocalizedUrl(keyOrPath, locale, locales, routesConfig) {
  const byKey = getRoutePath(keyOrPath, locale, routesConfig);
  if (byKey) return byKey;

  const key = indexOf(routesConfig).keyByPath.get(barePath(keyOrPath));
  const url = key && getRoutePath(key, locale, routesConfig);
  if (url) return url;

  // A page key written as a link: `/about.html`
  const byLink = getRoutePath(
    keyOrPath.replace(/^\//, "").replace(/\.html$/, ""),
    locale,
    routesConfig,
  );
  if (byLink) return byLink;

  const from = locales.find((l) => keyOrPath.startsWith(`/${l}/`));
  const rest = keyOrPath.slice(from ? from.length + 2 : 0).replace(/^\//, "");
  return `/${locale}/${rest}`;
}

// Helper function to get all route paths for a page key across all locales
export function getAllRoutePaths(pageKey, routesConfig) {
  const paths = {};
  const locales = routesConfig.locales || [];

  const route = getRoute(pageKey, routesConfig);
  if (!route) return paths;

  // Handle path - could be string or object with locale keys
  if (typeof route.path === "string") {
    // Use default path for all locales
    for (const locale of locales) {
      paths[locale] = `${routesConfig.basePath[locale]}${route.path}`;
    }
  } else if (typeof route.path === "object") {
    // Use locale-specific paths
    for (const locale of locales) {
      if (route.path[locale]) {
        paths[locale] = `${routesConfig.basePath[locale]}${route.path[locale]}`;
      }
    }
  }

  return paths;
}

// Load routes configuration. Every page path starts from basePath[locale],
// so a missing file or locale entry fails here, not as an undefined/... path.
export function loadRoutesConfig(locales) {
  const file = resolve("routes.config.json");
  let config;
  try {
    config = JSON.parse(readFileSync(file, "utf8"));
  } catch (err) {
    throw new Error(`Cannot load ${file}: ${err.message}`, { cause: err });
  }
  for (const locale of locales) {
    if (typeof config.basePath?.[locale] !== "string") {
      throw new Error(`${file}: basePath has no entry for locale "${locale}"`);
    }
  }
  return config;
}

// Load locale data
export function loadLocaleData(locales, dataDir) {
  const localeData = {};
  for (const locale of locales) {
    try {
      const data = JSON.parse(readFileSync(`${dataDir}/${locale}.json`, "utf8"));
      localeData[locale] = data;
    } catch (err) {
      // Going on would show the translation keys on every page
      if (err instanceof SyntaxError) {
        throw new Error(`${dataDir}/${locale}.json is not valid JSON: ${err.message}`, {
          cause: err,
        });
      }
      console.warn(`Could not load locale data for ${locale}:`, err.message);
      localeData[locale] = {};
    }
  }
  return localeData;
}

// Load meta data
export function loadMetaData(dataDir) {
  try {
    const metaData = JSON.parse(readFileSync(`${dataDir}/meta.json`, "utf8"));
    return metaData;
  } catch (err) {
    console.warn("Could not load meta.json:", err.message);
    return {};
  }
}

// Helper function to get nested object values
export function getNestedValue(obj, path) {
  return path.split(".").reduce((current, key) => current?.[key], obj);
}

// Helper function to get route property with locale fallback
export function getRouteProperty(route, property, locale) {
  const value = route[property];

  // If it's a primitive value, use it as default
  if (typeof value !== "object" || value === null) {
    return value;
  }

  // If it's an object, look for locale-specific value
  if (value[locale] !== undefined) {
    return value[locale];
  }

  // Fall back to default if available
  if (value.default !== undefined) {
    return value.default;
  }

  // No locale-specific or default value found
  return undefined;
}

// A translation in this locale, else in the default one, else undefined
export function findTranslation(localeData, locale, defaultLocale, key) {
  return (
    getNestedValue(localeData[locale] || {}, key) ??
    getNestedValue(localeData[defaultLocale] || {}, key)
  );
}

// Create real t() function with fallback and params - now supports nested keys
// `onMissing` gets the keys that this locale does not have
export function makeTranslator(localeData, locale, defaultLocale, onMissing) {
  return (key, params = {}) => {
    // Support nested keys like "homepage.title"
    let s = getNestedValue(localeData[locale] || {}, key);
    if (s === undefined || s === null) {
      s = getNestedValue(localeData[defaultLocale] || {}, key);
      onMissing?.(key, s === undefined || s === null ? undefined : defaultLocale);
      s ??= key;
    }

    // Handle parameter interpolation
    for (const [k, v] of Object.entries(params)) {
      s = s.replaceAll(`{{${k}}}`, String(v));
    }
    return s;
  };
}

// Generate content hash for cache busting
export function generateHash(content) {
  return createHash("md5").update(content).digest("hex").slice(0, 8);
}

// Links the rewriter never touches: any scheme (https:, mailto:, data:, …),
// protocol-relative, in-page (#…, ?…) and empty ones, and shared assets.
// The file name that a URL path stands for: `my%20file.pdf` is "my file.pdf"
export function decodePath(path) {
  const name = path.replaceAll("&amp;", "&");
  try {
    return decodeURIComponent(name);
  } catch {
    return name; // not encoded: a "%" of its own
  }
}

const UNTOUCHED_LINK_RE = /^(?:[a-z][a-z0-9+.-]*:|\/\/|#|\?|\/assets\/|$)/i;

// Rewrite links to be locale-aware using the routes configuration. A page key
// (`about`, `/about.html`) becomes that page's route. Any other relative URL
// resolves against the page's folder (`pageKey` relative to pagesDir) under
// the locale's basePath, where its images and sibling pages are emitted.
export function rewriteLinksWithRoutes(
  html,
  locale,
  routesConfig,
  linkRewrite,
  pageKey = "",
  isPublicFile = () => false, // root-relative path of a file copied as is
  onLink = () => {}, // gets each link, as it becomes and as it was
) {
  if (linkRewrite === "off") return html;

  const basePath = (routesConfig.basePath?.[locale] ?? `/${locale}`).replace(/\/$/, "");
  // An empty basePath ("") would match every link, so it never counts here.
  const prefixes = Object.values(routesConfig.basePath || {}).filter(Boolean);
  const isFinal = (link) =>
    UNTOUCHED_LINK_RE.test(link) ||
    prefixes.some((p) => link === p || link.startsWith(`${p}/`)) ||
    (link.startsWith("/") && isPublicFile(decodePath(link.replace(/[?#].*$/, ""))));

  const pageDir = posix.dirname(pageKey); // "." for a top-level page

  const resolveLink = (link) => {
    if (link.startsWith("/")) return `${basePath}/${link.replace(/^\/+/, "")}`;
    const url = new URL(link, `http://localhost${basePath}/${pageDir}/`);
    return url.pathname + url.search + url.hash;
  };

  const routeFor = (link) => {
    const [path] = /^[^?#]*/.exec(link);
    const key = path.replace(/^\//, "").replace(/\.html$/, "");
    // From a nested page, `setup.html` is its sibling before it is a
    // top-level page.
    const sibling = link.startsWith("/") ? key : posix.join(pageDir, key);
    const route =
      getRoutePath(sibling, locale, routesConfig) || getRoutePath(key, locale, routesConfig);
    return route && route + link.slice(path.length);
  };

  return html
    .replace(/href="([^"]*?)"/g, (match, href) => {
      const url = isFinal(href) ? href : routeFor(href) || resolveLink(href);
      onLink(url, href);
      return url === href ? match : `href="${url}"`;
    })
    .replace(/src="([^"]*?)"/g, (match, src) => {
      const url = isFinal(src) ? src : resolveLink(src);
      onLink(url, src);
      return url === src ? match : `src="${url}"`;
    });
}
