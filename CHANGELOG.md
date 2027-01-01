# Changelog

All notable changes to this project are documented in this file. Format loosely follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project follows [Semantic Versioning](https://semver.org/).

## [4.3.0] – 2027-01-01

### Fixed

- A stylesheet now comes after the files it `@import`s, as in a browser, so it can override them. It used to come before, and the imported rules won. If your site looks different after this, a rule in an imported file was overriding yours.

## [4.2.0] – 2026-12-31

### Added

- `vite-ssr-i18n-basic build` makes the same production build as `vite build` without starting Vite, which saves about 0.1 s. When a site needs Vite, it runs `vite build`. See [Building without Vite](./README.md#building-without-vite).

### Changed

- `npx vite-ssr-i18n-basic build` builds the site in the current folder. It used to make a new one in a folder named `build`.

## [4.1.0] – 2026-12-31

### Added

- `pagesIn('blog')` gives templates the Markdown pages in a folder, newest first, to list the posts of a blog. See [Lists of pages](./README.md#lists-of-pages).

## [4.0.0] – 2026-12-31

### Breaking

- Markdown is parsed with [md4w](https://github.com/ije/md4w), which was an option in 3.7.0: large sites build much faster. `marked` is no longer installed with the plugin. **If your site uses `markdown.extensions`, run `npm install -D marked`**, and nothing changes for it. Other pages look the same, except that `a~~b~~c` inside a word stays as written. Task lists get classes. `markdown.parser: "marked"` goes back.

### Fixed

- When `sharp` is missing or does not load, a build copies images as they are, with one warning. The asset manifest no longer lists WebP versions that were not made.

## [3.7.0] – 2026-12-31

### Added

- `markdown.parser: "md4w"` parses Markdown with [md4w](https://github.com/ije/md4w), if the site has installed it: large sites build much faster. See [A faster parser](./README.md#a-faster-parser).

### Fixed

- Two images with the same name, such as `photo.jpg` and `photo.webp`, are both kept. Since 3.5.0 one could delete the other from the output. The `.webp` you made is used, and none is made from the `.jpg`.
- The built-in 404 page has a small style of its own. It asked for five stylesheets that do not exist.
- CSS is minified without spaces around `{` and `}` again.
- A page with thousands of headings of the same text no longer takes long to build.

## [3.6.0] – 2026-12-31

### Added

- `markdown.highlight` colours code blocks while building: `true` uses [highlight.js](https://highlightjs.org/), which the site installs, and a function can use any other highlighter. Off by default.

## [3.5.0] – 2026-12-31

### Added

- `npx vite-ssr-i18n-basic my-site` makes a new site in two languages, ready to run.
- The plugin gives Vite the settings it needs: `vite.config.js` no longer has to have an empty entry, `emptyOutDir: false` and `publicDir`. A configuration that sets `build.rollupOptions.input` works as before.
- A production build lists missing translations and links to pages or files that do not exist. `checks: "error"` makes it fail on them, `checks: false` turns this off.
- Templates can use `siteUrl`. Search engines only accept `hreflang` links with full addresses: `absoluteUrl(getLocalizedUrl(currentPage, l), siteUrl)`.
- `incremental: true` makes a production build skip the pages whose source, layouts, translations, routes and assets are the same as when it last wrote them: 2,000 unchanged pages take 0.3 s. Off by default: a template that shows the date, or reads files on its own, would keep its old output.

### Changed

- An edit changes the open page in place, in about 20 ms: scroll position, form input and open menus stay, and tabs that show other pages are left alone. The page still reloads after an edit to JavaScript, or when elements come or go in a page that has scripts. An edit to CSS replaces the stylesheet.
- The dev server shows errors in the browser: a page that fails to render, and a `routes.config.json` or translation file that is not valid JSON.
- The dev server renders a page when it is opened instead of rendering the whole site first and after every edit. On 2,000 pages, the first one shows after 0.4 s instead of 2.2 s, and an edit to a layout after 35 ms instead of 1.5 s. Changes that come together make one rebuild. An error in a page is reported when the page is opened.
- Images are encoded in parallel and kept in Vite's `cacheDir` between builds. 12 photos took 26 s in every build that started without `dist`; on 4 cores they now take 6 s the first time and 0.3 s after that. PNGs are compressed with sharp's effort 7 instead of 10: about the same size in half the time.
- Large sites use all cores: they parse the Markdown, minify and write the pages. A first build of 2,000 different pages takes 0.8 s instead of 1.7 s, and one with nothing changed 0.4 s instead of 0.8 s. Sites under about 1.5 MB of Markdown, or with `markdown.extensions`, use one core as before.
- HTML is minified in one pass, in less than half the time, with the same result.
- Parsed Markdown is kept in `cacheDir` too: 2,000 pages build in 0.6 s instead of 1.2 s when most did not change. See "Faster builds in CI" in the README.
- `yaml` replaces `js-yaml` and its dependency `argparse`.

### Fixed

- A link such as `about.md#team` or `/about?x=1` leads to the page's translated address, like `about.md` does.
- `getLocalizedUrl('/about.html', 'fr')` finds the page's French address, as links in a page do. It gave `/fr/about.html` even when the page was at `/fr/a-propos`.
- A link to a public file with a space or an accent in its name is left alone. It got the language in front, and led nowhere.
- `vite preview` and the dev server answer an unknown URL with a 404. The preview used to show the home page, which hid broken links. Set `appType: "spa"` in `vite.config.js` to go back.
- A translation file that is not valid JSON fails the build. It went on, with the translation keys in the pages.
- Edits to CSS and JS did not show in the browser during development: the dev server let it keep them for a year. **Reload once without the cache (Ctrl+Shift+R, or Cmd+Shift+R) after upgrading**, to drop the copies it still has.
- A page with an empty frontmatter block failed the build.
- The dev server missed an edit when a file took more than a moment to be written: it read half of it, and Vite's watcher does not report what follows within 50 ms.
- On Windows, CSS, JS and Markdown assets had wrong entries in the asset manifest, so `asset()` and `inline_asset()` did not find them.

### Removed

- The `cacheFile` option of `AssetProcessor`, and the `.tmp/.asset-cache.json` file it named.

### Internal

- `bench/compare.js` times the same site with Hugo, Eleventy, Astro, VitePress and Zensical. A workflow runs it every week and updates the results in the README, from the `benchmarks` branch.
- CI covers Windows, macOS and Vite 5, runs without an npm cache, and checks the contents of the package in `npm test`. The release job uses only GitHub's own actions.

## [3.4.0] – 2026-12-31

### Changed
- The dev server rebuilds on Vite's own file watcher (`server.watch` options apply) instead of a second one; the `chokidar` dependency is gone (#29).
- `minifyHtml` uses a small built-in minifier instead of `html-minifier-terser`, about 45 times faster. It removes comments and collapses whitespace, and no longer touches attributes, inline scripts or inline styles (#34).
- Pages that were removed, renamed or rerouted since the last build are deleted from the output directory. Only pages the plugin wrote are deleted (#41).
- Builds are about 5 times faster than 3.3.0: 1.6 s instead of 8 s for 2,000 pages (1,000 Markdown files in two locales). Markdown is parsed once for all locales, files are written in parallel, and the time per page no longer grows with the number of routes. Production builds log the number of pages instead of one line each.

### Removed
- Dependencies `html-minifier-terser` and `glob`. The undocumented `cssPattern`, `jsPattern` and `imagePattern` options of `AssetProcessor` (`vite-ssr-i18n-basic/utils/asset-processor`) went with `glob`; the plugin never set them (#34, #35).

### Fixed
- **JS assets survive the production build.** The minifier cut everything after `//`, including in `"https://…"`, and joined lines that relied on their line ends. JS now goes through the minifier Vite ships, and CSS strings and `url()` are left alone (#44).
- The dev and preview servers serve files with the type of their extension, and non-HTML files as bytes: webmanifests and PDFs under `/<locale>/` no longer come back as `text/html`, nor fonts and webp under `/assets/` as `text/plain` (#25, #26).
- `/` is no longer a 500 for a single locale on a prefixed `basePath`, a query string no longer defeats route matching in dev, and the files of locales such as `pt-BR` are served (#26).
- `linkRewrite: "safety-net"` resolves relative `href`/`src` against the page's folder under its locale's `basePath`, instead of `/<locale>/`. Links and images on nested pages, and on sites with an empty or custom `basePath`, no longer break (#24).
- The generated 404 page and webmanifest no longer show key names such as `404.title` for missing translations, and the `INPLUGS` placeholder is gone from the webmanifest and root redirect (#37).
- Sitemap entries list the page in every locale as `hreflang` alternates, not only in their own (#38).
- Locales such as `pt-BR` work throughout: `about.pt-BR.eta` is a variant of `about`, `getLocalizedUrl` recognises the locale, and the root redirect matches the browser language to it (#40).
- `getLocalizedUrl` turns a path into the route of the same page in the other locale (`/en/about` → `/fr/a-propos`), so `hreflang` links on pages with localized paths are no longer dead.
- The dev server regenerates pages when `routes.config.json` changes (#39).
- Dev rebuilds run one at a time, and one that fails logs the error instead of stopping the server.
- Root-relative links to files in `public/` (`/logo.png`) no longer get the locale prefix (#36).

### Security
- `npm audit` reports no advisories, in production or development dependencies (#12, #34, #35).

### Internal
- `npm test` runs the whole suite locally, on `node:test`: unit tests, builds of the demo and fixture, and the dev and preview servers. It replaces the shell steps in CI (#42).
- All dependencies updated, including `vite` 8.4 (#12).
- `oxlint` and `oxfmt` check the code in CI. The Lighthouse tools are no longer installed with the project: the `lighthouse*` scripts fetch a pinned version when they run.

## [3.3.0] – 2026-10-02

### Added
- Images next to pages in `pagesDir` (png, jpg, gif, svg, webp, avif) are copied to the output under each locale's `basePath`, in build and dev, and the dev and preview servers serve them with their image type (#10).

### Changed (behaviour)
- **A missing or invalid `routes.config.json` fails the build**, as does a `basePath` without an entry for a configured locale. It used to warn and build `undefined/…` paths (#8).
- **A page without a route for a locale fails a production build**, with the page key, locale and a `routes.config.json` hint. It used to be skipped silently; dev keeps the warning. This includes a route whose localized `path` leaves a locale out (#9).
- `package.json` declares `engines.node >=22.12` (Node 20 reached end of life in April 2026); npm warns on older Node. The `vite >=5` peer range is unchanged (#14).

### Fixed
- The dev and preview servers only serve files inside the output directory; a malformed URL escape is a 404 instead of a 500.

### Security
- `brace-expansion` 5.0.12 in the lockfile (high-severity DoS advisory in the production tree) (#11).

### Internal
- Dependencies are locked with `package-lock.json` instead of `npm-shrinkwrap.json`, and releases use the latest npm again (#13).
- CI tests Node 22, 24 and 26; releases run on Node 24 (#14).
- The dev and preview servers share one route middleware instead of two copies (#15).

## [3.2.0] – 2026-10-02

### Added
- **Markdown pages.** `.md` files in `pagesDir` render straight to HTML (frontmatter, GitHub-style heading ids, `.md` links → `.html`) inside a layout, and reload on save in dev. Pages without a `routes.config.json` entry get an automatic route. New `markdown` option: `layout`, `eta` (opt-in Eta pass over the source for `t()` and helpers), `extensions` (marked extensions).
- Dependencies: `marked`, `js-yaml`.

### Changed
- A page variant suffix (`about.fr.eta`, `about.fr.md`) only counts when it is a configured locale; otherwise `about.fr` is a page of its own.
- Two files defining the same page (`about.eta` and `about.md`) fail the build.

### Fixed
- The dev and preview servers serve `/<route>.html` for routes without an extension, so links to emitted `.html` files work in dev.

## [3.1.0] – 2026-10-02

### Added
- `emitRootRedirect` option. Defaults to `locales.length > 1`.
- `minifyHtml` option (default `true`). Applies to pages, 404s and the root redirect. On a 386-page site, minification was 1.5 s of a 1.8 s `vite build` (#3).

### Performance
- Production builds cache compiled Eta templates. Every `include()` used to re-read and recompile its partial on every page; dev keeps the cache off so edits are picked up.

### Changed (behaviour)
- **Single-locale sites no longer get a root redirect by default.** It overwrote any page routed to `/`. A single-locale site on a prefixed `basePath` (e.g. `/en`) that relied on it now needs `emitRootRedirect: true`.
- **A page that fails to render now fails the production build.** It used to log `✗ Error rendering …` and exit 0 with the page missing. The dev server still logs and keeps running.
- Required directories are checked when a build or dev server starts, not when `vite.config.js` loads, so a generator can create `pagesDir` first.

### Security
- Optional dependency `sharp` bumped to `^0.35.5` (libvips CVE-2026-33327, CVE-2026-33328, CVE-2026-35590, CVE-2026-35591; libheif GHSA-g89c-p67h-r497, GHSA-2jg2-4ch7-h545). `^0.34.3` could not reach the fix.

### Fixed
- Locale index routes (`/<locale>/` → `<locale>/index.html`) and the link rewriter worked only for `en` and `fr`; they now use the configured `locales` and `basePath`.
- Removed two debug logs (the asset manifest and the full page list) printed on every build.

## [3.0.0] – 2026-05-27

### Changed (breaking)
- **Package renamed**: `vite-ssr-nunjucks-i18n-basic` → `vite-ssr-i18n-basic`. The old name remains on npm at 2.x for legacy installs; new releases ship under the new name.
- **Templating engine swapped from Nunjucks to [Eta](https://eta.js.org/)** (Nunjucks last release April 2023; Eta last release April 2026). All site templates must be rewritten:
  - File extension: `.njk` → `.eta`
  - `{% extends "main.njk" %}` + `{% block content %}…{% endblock %}` → `<% layout('/layouts/main') %>…` (the layout uses `<%~ body %>` to inject the child)
  - `{% include "x" %}` → `<%~ include('/partials/x') %>`
  - `{% if … %} … {% endif %}` / `{% for x in xs %} … {% endfor %}` → native JS inside `<% … %>`
  - `{{ var }}` (escaped) → `<%= var %>`
  - `{{ var | safe }}` (raw) → `<%~ var %>`
  - `{{ list | dump | safe }}` → `<%~ JSON.stringify(list) %>`
  - `{{ var | upper }}` → `<%= var.toUpperCase() %>`
- Filters registered via `env.addFilter(...)` are gone. The plugin still exposes `url`, `absoluteUrl`, `eq`, `locale_url` as plain helper functions on every render — call them as `<%= absoluteUrl(x, base) %>` instead of piping `{{ x | absoluteUrl(base) }}`.
- `inline_asset` and `data_uri` no longer return Nunjucks `SafeString`. Use the raw output prefix at the template level: `<%~ inline_asset('/x.css') %>`.

### Internal
- `nunjucks` dependency removed; `eta@^4.6.0` added (smaller dep tree, zero new vulnerabilities).
- Eta is instantiated with `useWith: true`, `autoEscape: true`, `cache: false`, `views: srcDir`. The single `views` root lets templates reference partials/layouts/pages by absolute path (`/layouts/main`, `/partials/head`, `/pages/foo`).
- Generators (sitemap, notfound, webmanifest, root-redirect) now use isolated Eta instances rooted at the plugin's bundled `plugins/templates/` directory.
- `PageRenderer.setNunjucksEnv` → `PageRenderer.setEta`; new `PageRenderer.setGlobals` accepts the helpers object that gets spread into every render's data. Same change on `NotFoundGenerator`.

### Migration
Verified on a real consumer site: rendered HTML output is byte-identical to the previous Nunjucks build for the same templates (after the mechanical syntax conversion above).

## [2.4.0] – 2026-05-26

### Added
- New plugin option `emitWebmanifest` (default `true`). Set to `false` to skip generating per-locale `site.webmanifest` files. Useful for non-PWA sites where the manifest just adds a request to the critical path.

## [2.3.0] – 2026-05-26

### Changed
- The webmanifest generator now honours `icons`, `theme_color`, `background_color`, and `display` from the consumer's `public/site.webmanifest` (previously these were hardcoded in the bundled template). Falls back to the prior defaults when `public/site.webmanifest` is absent or doesn't declare a field, so existing setups keep working without changes.
- `dir` (text direction) is now emitted in the generated webmanifest, derived from `localesMeta[locale].rtl` like elsewhere in the plugin.

### Fixed
- Removed the hardcoded `"INPLUGS CO2 Calculator"` description fallback — defaults to an empty string when nothing else resolves. Generic plugin consumers should never have seen INPLUGS in their output, but it's worth being explicit.

## [2.2.0] – 2026-05-26

### Added
- New Nunjucks global `data_uri(logicalPath)` — returns the asset as a `data:` URI. Inferred MIME type from the file extension; SVG is URL-encoded (smaller and still human-readable), everything else is base64. Lets templates inline small images (avatars, logos) so the LCP image arrives in the first network round-trip alongside the HTML:

  ```njk
  <img src="{{ data_uri('/assets/images/avatar.webp') }}" alt="…">
  ```

## [2.1.0] – 2026-05-26

### Added
- New Nunjucks global `inline_asset(logicalPath)` — resolves the path through the asset manifest and returns the file contents as a `SafeString`. Lets templates inline processed (minified, hashed) CSS/JS straight into the document for critical-path optimisation:

  ```njk
  <style>{{ inline_asset('/assets/styles/main.css') }}</style>
  ```

## [2.0.1] – 2026-05-26

### Fixed
- `NotFoundGenerator` was emitting `dist/404.html` instead of `dist/<locale>/404.html` when the `landing_page` route used `path: "/"`. The locale directory is now derived by taking the first non-empty segment of the resolved path (matching `WebmanifestGenerator`'s behaviour) — `dirname("en/")` returns `"."`, which collapsed all locales into a single file.

## [2.0.0] – 2026-05-26

### Added
- Initial npm release. Extracted the plugin from the [INPLUGS-CO2](https://github.com/EPFL-ENAC/INPLUGS-CO2) repo and packaged it for distribution.
- Modular structure under `plugins/`:
  - `utils/locale-utils.js` — shared route/locale/translator helpers.
  - `utils/asset-processor.js` — CSS/JS/image pipeline with cache-busting hashes and optional WebP conversion via [sharp](https://sharp.pixelplumbing.com/).
  - `utils/page-renderer.js` — per-locale page rendering with hreflang `alternates`, route-based output paths, and link rewriting.
  - `generators/sitemap-generator.js` — per-locale sitemaps + sitemap-index.
  - `generators/notfound-generator.js` — per-locale `404.html` generation.
  - `generators/webmanifest-generator.js` — per-locale `site.webmanifest`.
  - `generators/root-redirect-generator.js` — root `index.html` with cookie-based language detection.
- Bundled Nunjucks templates for the four generators (`templates/*.njk`). Loaded via `import.meta.url` so the plugin works regardless of consumer CWD.
- Each generator uses an isolated `nunjucks.Environment` to avoid mutating the user's global env.
- `package.json` exposes `main`/`exports`/`files` for installable npm distribution. `vite` is a `peerDependency`; `sharp` is an `optionalDependency`.

[3.0.0]: https://github.com/guilbep/vite-ssr-i18n-basic/releases/tag/v3.0.0
[2.4.0]: https://github.com/guilbep/vite-ssr-nunjucks-i18n-basic/releases/tag/v2.4.0
[2.3.0]: https://github.com/guilbep/vite-ssr-nunjucks-i18n-basic/releases/tag/v2.3.0
[2.2.0]: https://github.com/guilbep/vite-ssr-nunjucks-i18n-basic/releases/tag/v2.2.0
[2.1.0]: https://github.com/guilbep/vite-ssr-nunjucks-i18n-basic/releases/tag/v2.1.0
[2.0.1]: https://github.com/guilbep/vite-ssr-nunjucks-i18n-basic/releases/tag/v2.0.1
[2.0.0]: https://github.com/guilbep/vite-ssr-nunjucks-i18n-basic/releases/tag/v2.0.0
