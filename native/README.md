# Native builder: an experiment

The same site as the plugin makes, from a program in C with some assembly. No Node, no packages: one file of 1.4 MB. It is not part of the npm package.

```sh
native/build.sh                         # needs a C compiler
native/build/site my-site               # makes my-site/dist
native/build/site dev my-site           # serves it, and reloads pages at each change
```

## Speed

2,000 pages, 4 cores of a 2.3 GHz Xeon, whole process, the best of 5 runs, in ms:

| | First build | One page edited | Nothing changed |
| - | - | - | - |
| Hugo 0.172.1 | 706 | 710 | 884 |
| Plugin 4.2.0, its build command, `incremental` | 407 | 206 | 120 |
| This, without assembly | 17.9 | 4.7 | 4.7 |
| This | 17.5 | 5.2 | 4.4 |

Starting any program takes 1.6 ms of that, and the disk most of the rest: a program that only creates 2,000 files of this size needs 7.6 ms. So with all four cores the assembly hardly shows in the whole; it does in the processor's time below. `node native/bench.mjs` measures the last three, and the Markdown converters alone:

| One core, 2,002 files | ms | MB/s |
| - | - | - |
| md4c, then minifying | 85 | 69 |
| The fast converter in C | 19 | 309 |
| With AVX2 | 6.8 | 864 |
| With AVX-512 | 5.5 | 1,074 |

These pages are all alike, which flatters every tool. On the 69 posts of a real blog, md4c takes 2.2 ms, the C 1.2 ms and the assembly 0.65 ms.

On GitHub's machines (first build / one page edited, in ms):

| | Plugin 4.2.0 | This | Converter in C | With assembly |
| - | - | - | - | - |
| Linux, ARM | 356 / 212 | 15.7 / 4.1 | 11.2 | 6.3 |
| Linux, AMD EPYC | 525 / 275 | 30.8 / 6.3 | 13.9 | 5.3 |
| macOS, M1 (virtual) | 522 / 225 | 93.4 / 7.4 | 13.0 | 7.1 |

What made the difference, in order:

1. **Not emptying files before writing them.** ext4 waits for the disk then: making all pages again went from 93 to 22 ms.
2. **Working layouts out once** for each language, minified and with their links rewritten, instead of for each page: 22 to 11 ms.
3. **Assembly for finding what matters in the text,** 64 bytes at a time: the program's own time went from 24 to 10 ms of processor.
4. Less work at the start, and a static program: 1.5 ms of the 5 that a small edit takes.

Other compilers and flags (Clang, `-march=native`, profile-guided) changed 10% at most. One thread per folder when making files, which looked sure to help, did not.

## Templates

Pages are `.md`, or `.html` templates in `src/pages`; layouts are in `src/layouts`, partials in `src/partials`. `routes.config.json` and `src/data` are the plugin's.

```html
{{ layout main }}
{{ title = t home.title }}
<h1>{{ t home.title }}</h1>
{{ each l in languages }}<a href="{{ here l }}"{{ if l == locale }} aria-current="true"{{ end }}>{{ upper l }}</a>{{ end }}
{{ each post in pages blog }}<a href="{{ post.path }}">{{ post.title }}</a> {{ post.date }}{{ end }}
```

All of the language is at the top of [template.h](template.h), and [starter/](starter) is the plugin's starter in it. `site.json` has the settings:

| | |
| - | - |
| `siteUrl`, `defaultLocale` | as the plugin's |
| `layout` | of Markdown pages that name none; `"main"` |
| `rewriteLinks`, `sitemaps`, `notFound`, `redirect`, `webManifest` | `false` turns it off |
| `checks` | `"error"`: the program fails when a link or translation is missing |

## How we know that it makes the same

- Three sites, the starter, the 2,000 pages and a real one of 140, have HTML, sitemaps, manifests and stylesheets that are byte for byte the plugin's.
- `fuzz` makes random pages, and compares the fast converter with md4c, and the assembly with C. `compare.mjs` compares both with the plugin.
- `fuzz-site.mjs` builds sites with random mistakes in their templates, settings and pages.
- `minify-check.mjs` does that for HTML and CSS. `minify-js-check.mjs` has Oxc read scripts before and after.
- `build.sh check` makes each page both ways, with and without the layout that was worked out before, under AddressSanitizer.

## What it lacks

- **Images** are copied as they are: no recompressing, no WebP version.
- **Scripts** keep their names, so they are some 6% larger than with Oxc; one that the program is not sure about is left alone.
- **Eta templates.** Existing ones have to be written again, and there is no JavaScript in templates.
- **Code highlighting**, `marked` and its extensions, `localesMeta`, a 404 page with its own Markdown in all languages.
- **Frontmatter** is `name: value` lines. Lists and nested values are an error.
- **Windows.** Linux and macOS only.
- **Vite**: no plugins, TypeScript, or packages in scripts.

## Files

| | |
| - | - |
| `site.c` | pages, templates at work, links, files |
| `plan.h` | layouts worked out before the pages |
| `template.h`, `pages.h`, `extras.h`, `checks.h`, `dev.h` | reading templates; built-in pages; sitemaps and the like; missing links; the server |
| `markdown.c` | the fast converter, and what the plugin does after md4c |
| `index-*.S` | the assembly: AVX-512, AVX2, ARM |
| `html.h`, `base.h` | minifying; strings, files, JSON |
| `vendor/md4c` | [md4c](https://github.com/mity/md4c) 0.5.3, MIT, with one line changed |
