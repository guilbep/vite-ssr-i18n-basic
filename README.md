# vite-ssr-i18n-basic

[![npm version](https://img.shields.io/npm/v/vite-ssr-i18n-basic.svg)](https://www.npmjs.com/package/vite-ssr-i18n-basic)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)

A Vite plugin that turns [Eta](https://eta.js.org/) templates + locale JSON files into a multi-locale static site. Generates one HTML file per page per locale, plus per-locale sitemaps, 404 pages, and webmanifests. Processes CSS/JS/images with cache-busting hashes and optional WebP conversion.

- **i18n without repeating templates:** write a page once, get it in every locale.
- **Markdown inside your templates:** `.md` files render straight into an Eta layout.
- **Fast:** 2,000 Markdown pages build in 0.5 s, and in 0.3 s after an edit. See [how it compares](#speed) with Hugo, Eleventy, Astro, VitePress and Zensical.
- **Few dependencies:** `eta`, `md4w` and `yaml`, none of which has dependencies of its own, plus `sharp` if you want image optimisation.

Designed to be light: the [demo site](./src) ships under 8 KB total transfer per locale.

> **Renamed in 3.0.0**: previously published as `vite-ssr-nunjucks-i18n-basic` (Nunjucks-backed). The 3.x line replaces the templating engine with Eta — see [CHANGELOG](./CHANGELOG.md) for the migration guide.

## Quick start

```bash
npx vite-ssr-i18n-basic my-site
cd my-site
npm install
npm run dev
```

You get a small site in English and French: a layout, a page made from a template, one in Markdown, and a language menu. `npm run build` writes it to `dist/`.

### In an existing project

```bash
npm install -D vite vite-ssr-i18n-basic
```

`vite.config.js`:

```js
import { defineConfig } from "vite";
import { createMultiLocalePlugin } from "vite-ssr-i18n-basic";

export default defineConfig({
  plugins: [
    createMultiLocalePlugin({
      locales: ["en", "fr"],
      defaultLocale: "en",
      siteUrl: "https://example.com",
    }),
  ],
});
```

Vite needs no other settings. If you set `build.rollupOptions.input` or have an `index.html` at the root, Vite builds that too, and `build.emptyOutDir` must then be `false`.

## Required directory layout

```
.
├── routes.config.json     # route table (see below)
├── src/
│   ├── pages/             # *.eta pages (one per route key)
│   ├── layouts/           # base templates (referenced via `<% layout() %>`)
│   ├── partials/          # includes (`<%~ include() %>`)
│   ├── data/
│   │   ├── en.json        # locale data — keys consumed by `t()`
│   │   ├── fr.json
│   │   └── meta.json      # site-wide non-locale data
│   └── assets/
│       ├── css/           # processed, hashed, manifested
│       ├── js/            # processed, hashed, manifested
│       └── images/        # hashed; png/jpg/jpeg get WebP siblings
└── public/                # copied to dist/ verbatim
```

All of `src/`, `src/pages`, `src/layouts`, `src/partials`, `src/data` must exist or the plugin throws on startup.

## routes.config.json

```json
{
  "hostname": "https://example.com",
  "locales": ["en", "fr"],
  "basePath": { "en": "/en", "fr": "/fr" },
  "routes": [
    { "key": "landing_page", "path": "/", "title": { "en": "Home", "fr": "Accueil" } },
    { "key": "about", "path": { "en": "/about", "fr": "/a-propos" } },
    { "key": "404", "path": "/404", "hidden": true }
  ]
}
```

- `key` matches the page filename (`src/pages/<key>.eta`).
- `path` is appended to `basePath[locale]`. Can be a string (same for all locales) or an object per locale.
- `landing_page` is special — used by the 404 and webmanifest generators to determine the per-locale output directory.
- The file is read from the working directory. The plugin throws if it is missing, is not valid JSON, or has no `basePath` entry for one of the plugin's `locales` (`""` is a valid entry).

## Locale data

`src/data/<locale>.json` is spread into every template's context. Use nested keys with `t()`:

```json
{
  "homepage": { "title": "Welcome", "greeting": "Hello {{name}}!" }
}
```

```eta
<%= t('homepage.title') %>
<%= t('homepage.greeting', { name: 'Pierre' }) %>
```

Missing keys fall back to `defaultLocale`, then to the key string.

## Template syntax (Eta cheatsheet)

The plugin is configured with `useWith: true`, so render-context fields are exposed as bare identifiers (no `it.` prefix). The full Eta reference is at [eta.js.org](https://eta.js.org/), but in practice you'll only need:

| Eta                              | Output                                                         |
|----------------------------------|----------------------------------------------------------------|
| `<%= expr %>`                    | HTML-escaped output                                            |
| `<%~ expr %>`                    | Raw (unescaped) output — for trusted HTML, JSON, inlined CSS   |
| `<% code %>`                     | Run JS, no output (use for `if`, `for`, etc.)                  |
| `<% layout('/layouts/main') %>`  | Wrap this template's render in another layout                  |
| `<%~ body %>`                    | (Inside a layout) inject the child template's output           |
| `<%~ include('/partials/x') %>`  | Inline a partial                                               |

## Template helpers

All helpers are available as bare identifiers in templates.

| Helper                          | What it does                                                                                                       |
|---------------------------------|--------------------------------------------------------------------------------------------------------------------|
| `t(key, params?)`               | Translate. Supports nested keys and `{{param}}` interpolation.                                                     |
| `asset(logicalPath)`            | Resolve a logical path (e.g. `/assets/styles/main.css`) to its hashed physical path via the manifest.              |
| `inline_asset(logicalPath)`     | Read the processed (minified, hashed) asset's contents and return them inline. Pair with `<%~` for critical CSS.   |
| `data_uri(logicalPath)`         | Return a `data:` URI (MIME inferred; SVG URL-encoded, others base64). Pair with `<%~` to inline a small LCP image. |
| `manifest`                      | The full asset manifest object.                                                                                    |
| `siteUrl`                       | The `siteUrl` option. `hreflang` links need full addresses: `absoluteUrl(getLocalizedUrl(currentPage, l), siteUrl)`. |
| `getLocalizedUrl(path, locale)` | Localized URL for the current page in another locale (hreflang).                                                   |
| `getRouteUrl(key, locale?)`     | URL for a route by key.                                                                                            |
| `pagesIn(folder)`               | The Markdown pages in a folder, to list them. See [Lists of pages](#lists-of-pages).                              |
| `isCurrentLocale(locale)`       | `true` when rendering for `locale`.                                                                                |
| `url`, `absoluteUrl`, `eq`, `locale_url` | Small URL helper functions.                                                                               |

Per-render context also includes: `locale`, `locales`, `alternates`, `defaultLocale`, `rtl`, `meta` (from `meta.json`), `navItems`, `themeColor`, `page`, plus everything from the active locale data.

### Inlining critical CSS (example)

```eta
<style><%~ inline_asset('/assets/styles/main.css') %></style>
```

Removes the render-blocking stylesheet request entirely. CSS still lives in `src/assets/css/` as an editable source file — the plugin minifies, hashes, and inlines the processed version at template render time.

### Inlining a small LCP image (example)

```eta
<img src="<%~ data_uri('/assets/images/avatar.webp') %>" alt="…" width="200" height="200">
```

The LCP image then ships inside the HTML — no extra request, no extra RTT. Good for tiny images (≤ a few KB). Use sparingly — base64 inflates by ~33 % and is mostly incompressible, so it only pays off for assets small enough to keep your HTML well under the [14 KB initial-window rule](https://endtimes.dev/why-your-website-should-be-under-14kb-in-size/).

## Plugin options

All options have sensible defaults:

| Option | Default | Notes |
|---|---|---|
| `srcDir` | `"src"` | |
| `pagesDir` | `"src/pages"` | |
| `layoutsDir` | `"src/layouts"` | |
| `partialsDir` | `"src/partials"` | |
| `dataDir` | `"src/data"` | |
| `outputDir` | `"dist"` | Production output. |
| `devOutputDir` | `".tmp"` | Dev mode output (cleaned on exit). |
| `defaultLocale` | `"en"` | Must appear in `locales`. |
| `locales` | `["en", "fr"]` | |
| `siteUrl` | `"https://example.com"` | Used in sitemaps, and available in templates: `absoluteUrl(path, siteUrl)`. |
| `localesMeta` | `{}` | Per-locale `{ name, rtl }`. |
| `emitSitemaps` | `true` | |
| `emit404s` | `true` | |
| `emitWebmanifest` | `true` | Set to `false` to skip per-locale `site.webmanifest` generation. |
| `linkRewrite` | `"safety-net"` | Turns page keys in `href` into that page's route, and resolves other relative `href`/`src` against the page's folder under `basePath`. `"off"` disables. |
| `emitRootRedirect` | `locales.length > 1` | Root `index.html` that redirects to the visitor's language. Off by default for a single locale, so a page routed to `/` is not overwritten. |
| `markdown` | `{}` | `.md` pages: `{ layout, eta, highlight, parser, extensions }`. See [Markdown pages](#markdown-pages). |
| `checks` | `"warn"` | What a production build does about missing translations and links to nothing: list them, fail with `"error"`, or `false` to skip. See [Checks](#checks). |
| `incremental` | `false` | Production builds only render the pages that changed. See [Incremental builds](#incremental-builds). |
| `minifyHtml` | `true` | Minify every emitted HTML file (pages, 404s, root redirect) in production: comments are removed and whitespace collapsed. Attributes, inline scripts and styles, and elements such as `<pre>` are left as written. `false` skips it. |
| `copyPublic` | `true` | |

## Markdown pages

`.md` files in `pagesDir` render straight to HTML next to `.eta` pages, and the dev server reloads them on save. A page without a `routes.config.json` entry gets one: `index.md` → `/`, `guide/setup.md` → `/guide/setup`. List it there to give it localized paths or titles.

```markdown
---
title: Setup # default: the first # heading
layout: /layouts/docs # default: markdown.layout, then /layouts/main
eta: true # run Eta over this page first (default: markdown.eta)
---

# Setup

<%= t('setup.intro') %>
```

The layout receives everything an `.eta` page gets, plus `title`, `frontmatter` and `body` (the rendered HTML, output with `<%~ body %>`). Headings get GitHub-style ids, and relative `*.md` links point to the `.html` pages. Images in `pagesDir` (png, jpg, jpeg, gif, svg, webp, avif) are copied as-is to the same relative path under each locale's `basePath`: `pagesDir/img/a.png` → `<out><basePath>/img/a.png`.

The Eta pass is off by default: with it on, any `<%` in the page, code samples included, is executed. Turn it on for pages that need `t()` or other helpers.

```js
createMultiLocalePlugin({
  markdown: {
    layout: "/layouts/main",
    eta: false,
    highlight: false, // see below
    extensions: [], // for marked, see below
    parser: "md4w", // or "marked", the default with extensions
  },
});
```

### Lists of pages

`pagesIn('blog')` returns the Markdown pages in `src/pages/blog`, in the language of the current page: the newest first, by the `date` in their frontmatter (`date: 2026-12-31`), then those without a date. `pagesIn('/')` returns all. Each has a `path`, a `title`, a `key` and its `frontmatter`. In a template such as `src/partials/posts.eta`:

```eta
<ul>
<% for (const post of pagesIn('blog').filter((post) => !post.frontmatter.draft)) { %>
  <li><a href="<%= post.path %>"><%= post.title %></a> <%= post.frontmatter.date ?? '' %></li>
<% } %>
</ul>
```

To show it in the middle of a Markdown page, put a marker there, such as `<!-- posts -->`, and give the page a layout (`layout: /layouts/blog`) that replaces it:

```eta
<% layout('/layouts/main') %>
<%~ body.replace('<!-- posts -->', () => include('/partials/posts')) %>
```

An [incremental build](#incremental-builds) always renders the pages that use `pagesIn` again.

### Extensions

Markdown is parsed by [md4w](https://github.com/ije/md4w), which is written in C and compiled to WebAssembly: it is most of the reason why large sites build [fast](#speed). It has no extensions. For those, install [marked](https://marked.js.org/), which is then used instead:

```bash
npm install -D marked
```

```js
import footnote from "marked-footnote";

createMultiLocalePlugin({ markdown: { extensions: [footnote()] } });
```

`parser: "marked"` uses it without extensions. Pages look the same with both, and headings have the same ids. The differences with md4w:

- Strikethrough inside a word, such as `a~~b~~c`, stays as it is written.
- Task lists get the classes `task-list-item` and `task-list-item-checkbox`.

md4w is pinned to one exact version, as precompiled code is harder to review than JavaScript.

### Code highlighting

Code is coloured while building, so pages need no script for it. Install [highlight.js](https://highlightjs.org/), which has no dependencies:

```bash
npm install -D highlight.js
```

```js
createMultiLocalePlugin({ markdown: { highlight: true } });
```

A block needs its language after the opening `` ``` ``. Without one, or with one that highlight.js does not know, it stays plain. The colours are up to your CSS: copy one of the [themes](https://github.com/highlightjs/highlight.js/tree/main/src/styles), or start with this one, for light and dark mode:

```css
:root { color-scheme: light dark; }
.hljs-comment { color: light-dark(#59636e, #9198a1); }
.hljs-keyword, .hljs-selector-tag { color: light-dark(#cf222e, #ff7b72); }
.hljs-string, .hljs-regexp { color: light-dark(#0a3069, #a5d6ff); }
.hljs-number, .hljs-literal, .hljs-attr, .hljs-attribute { color: light-dark(#0550ae, #79c0ff); }
.hljs-title, .hljs-section { color: light-dark(#8250df, #d2a8ff); }
.hljs-name, .hljs-tag { color: light-dark(#116329, #7ee787); }
.hljs-built_in, .hljs-type { color: light-dark(#953800, #ffa657); }
```

To use another highlighter, give a function `(code, language) => html`. It returns the coloured code, a whole `<pre>`, or `undefined` to leave the block plain. With [Shiki](https://shiki.style/):

```js
import { createHighlighter } from "shiki";

const shiki = await createHighlighter({ themes: ["github-light"], langs: ["js", "css"] });
const highlight = (code, lang) =>
  shiki.getLoadedLanguages().includes(lang)
    ? shiki.codeToHtml(code, { lang, theme: "github-light" })
    : undefined;
```

With a function, as with `extensions`, Markdown is parsed on one core and not kept between builds.

## Speed

[![Build times of this plugin, Hugo, Eleventy, Astro, VitePress and Zensical](https://raw.githubusercontent.com/guilbep/vite-ssr-i18n-basic/benchmarks/results.svg)](https://github.com/guilbep/vite-ssr-i18n-basic/tree/benchmarks)

Measured [every week](./.github/workflows/benchmark.yml) with the latest version of each tool, best of 3. Half of the pages are in English and half in French, all different, in a plain layout without syntax highlighting. It is not the same job for each:

- VitePress also makes a client-side app, and Zensical a full documentation theme, with a search index and a menu of all pages.
- This plugin also minifies the HTML and writes sitemaps, which the others were not asked to.

Run it on your machine with `node bench/compare.js <folder>`.

## Co-located page variants

```
src/pages/about.eta        # default
src/pages/about.fr.eta     # used for /fr/
```

The locale-specific file wins; otherwise the default is used and the missing locale appears in `alternates` for hreflang.

## Checks

A production build lists the mistakes that are easy to miss:

```
⚠️  2 problems found:
   src/data/fr.json has no "homepage.title": index.eta shows the "en" text
   /fr/tarifs (written "tarifs.html") does not exist: linked from about.md and 3 more
```

- **Translations:** every key that a page asks `t()` for and that its language does not have.
- **Links:** every `href` and `src` to a page or file of your own site that is not in the output. Links to other sites and the `#part` of a link are not checked, nor is anything with `linkRewrite: "off"`.

Use `checks: "error"` to make the build fail on them, in CI for instance. If your host serves paths that are not files, such as redirects or an API, keep `"warn"`.

## Faster builds in CI

Encoded images and parsed Markdown are kept in Vite's [`cacheDir`](https://vite.dev/config/shared-options.html#cachedir), `node_modules/.vite` by default. A machine that starts from scratch gets the benefit by restoring that folder, after `npm ci`, which empties `node_modules`:

```yaml
- run: npm ci
- uses: actions/cache@v4
  with:
    path: node_modules/.vite
    key: site-${{ github.run_id }}
    restore-keys: site-
- run: npm run build
```

Deleting the folder is always safe. Markdown is not cached when `markdown.extensions` is set, since an extension can depend on anything.

## Building without Vite

```json
"build": "vite-ssr-i18n-basic build"
```

Starting Vite takes about 0.1 s, and in a production build of this plugin it has nothing to do. This command writes the same files as `vite build` without it: 2,000 pages in 0.35 s instead of 0.46 s, or 0.11 s instead of 0.21 s when nothing changed and [`incremental`](#incremental-builds) is on. `vite` and `vite preview` stay as they are.

If the site does need Vite, such as for another plugin that takes part in the build, the command runs `vite build` and says why. It also does before Node 22.15.

A site with scripts in `src/assets/js` gains less, as they go through Vite's minifier.

## Incremental builds

With `incremental: true`, a production build leaves a page alone when its source and everything templates can use are the same as in the previous build: layouts, partials, translations, routes, assets, public files, `vite.config.js` and what it imports. It needs the previous `dist` and `cacheDir`; without them, every page is rendered.

Leave it off if a template's output depends on something else, such as the current date, an environment variable or a file it reads itself: unchanged pages would keep the old value.

## Asset pipeline

- **CSS**: `@import` resolved + concatenated, minified in prod, hashed.
- **JS**: minified in prod, hashed. Exposed to templates via `<name>Hash` keys in `assetHashes`.
- **Images** (`png/jpg/jpeg/webp/avif/svg/gif`): in prod, optimized via [sharp](https://sharp.pixelplumbing.com/) and given a WebP sibling. It is installed with the plugin; where it can't be, images are copied as they are and the build says so. Encoded in parallel, and kept between builds.

The mapping logical → physical is exposed as the `manifest` helper.

## Demo

The [`src/`](./src), [`routes.config.json`](./routes.config.json), and [`vite.config.js`](./vite.config.js) in this repo are a working demo. `npm install && npm run build` produces `dist/en/` and `dist/fr/`.

## Contributing

PRs welcome. See [CHANGELOG.md](./CHANGELOG.md) for release history.

## License

MIT
