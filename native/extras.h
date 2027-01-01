// extras.h: what a site gets besides its pages: sitemaps, 404 pages, web
// manifests, the redirect to a visitor's language. Included by site.c.
#include "pages.h"

static Json *settings;
static int wanted(const char *name, int otherwise) { // a yes or no in site.json
  Json *value = get(settings, str(name));
  return value ? !is(value, "false") : otherwise;
}

static void add_json_text(Buf *b, Str s) {
  add_char(b, '"');
  for (size_t i = 0; i < s.n; i++) {
    unsigned char c = s.p[i];
    const char *at = c ? strchr("\"\"\\\\\nn\rr\tt\bb\ff", c) : NULL;
    if (c == '"' || c == '\\') add_char(b, '\\'), add_char(b, c);
    else if (c < 32 && at) add_char(b, '\\'), add_char(b, at[1]);
    else if (c < 32) add(b, text("\\u%04x", c));
    else add_char(b, c);
  }
  add_char(b, '"');
}
static void add_json(Buf *b, Json *json) {
  if (json->type == '"') {
    add_json_text(b, json->text);
  } else if (json->type == 'x') {
    add(b, json->text);
  } else {
    add_char(b, json->type);
    for (Json *c = json->child; c; c = c->next) {
      if (c != json->child) add_char(b, ',');
      if (json->type == '{') add_json_text(b, c->key), add_char(b, ':');
      add_json(b, c);
    }
    add_char(b, json->type == '{' ? '}' : ']');
  }
}

// Written only when it is not the same already
static void write_changed(const char *path, Str content) {
  Buf old = {0};
  if (!make_all && read_into(&old, path, 0) && same(as_str(old), content)) return free(old.p);
  free(old.p);
  write_file(path, content);
}

static void make_sitemaps(Str today) {
  Buf index = {0};
  add(&index, S("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<sitemapindex xmlns=\"http://www.sitemaps.org/schemas/sitemap/0.9\">\n"));
  for (int l = 0; l < locale_count; l++) {
    Buf b = {0};
    reserve(&b, page_count * (400 + 160 * locale_count));
    add(&b, S("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<urlset xmlns=\"http://www.sitemaps.org/schemas/sitemap/0.9\" "
              "xmlns:xhtml=\"http://www.w3.org/1999/xhtml\">\n"));
    for (size_t i = 0; i < page_count; i++) {
      Page *page = &pages[i];
      if (!page->path[l].n) continue;
      add(&b, S("    <url>\n    <loc>")), add(&b, site_url), add(&b, page->path[l]);
      add(&b, S("</loc>\n    <lastmod>")), add(&b, today);
      add(&b, S("</lastmod>\n    <changefreq>weekly</changefreq>\n    <priority>"));
      add(&b, page->priority.n ? page->priority : S("0.8"));
      add(&b, S("</priority>\n    "));
      for (int a = 0; a < locale_count; a++) {
        if (!page->path[a].n) continue;
        add(&b, S("                    <xhtml:link rel=\"alternate\" hreflang=\"")), add(&b, locales[a]);
        add(&b, S("\" href=\"")), add(&b, site_url), add(&b, page->path[a]), add(&b, S("\" />\n"));
      }
      add(&b, S("                </url>\n"));
    }
    add(&b, S("</urlset>\n"));
    write_changed(text("dist/sitemap-%.*s.xml", ARG(locales[l])).p, as_str(b));
    add(&index, text("    <sitemap>\n    <loc>%.*s/sitemap-%.*s.xml</loc>\n    <lastmod>%.*s</lastmod>\n    </sitemap>\n", ARG(site_url),
                     ARG(locales[l]), ARG(today)));
  }
  add(&index, S("</sitemapindex>\n"));
  write_changed("dist/sitemap-index.xml", as_str(index));
}

// The folder of a language: the first part of its home page's path
static Str folder_of(int l) {
  Page *home = find_page(S("landing_page"));
  if (!home || !home->path[l].n) return locales[l];
  Str p = home->path[l];
  while (p.n && *p.p == '/') p = from(p, 1);
  size_t n = 0;
  while (n < p.n && p.p[n] != '/') n++;
  return n ? (Str){p.p, n} : locales[l];
}

static Str translation(int l, const char *key, const char *second, Str otherwise) {
  const char *keys[] = {key, second};
  for (int k = 0; k < 2; k++) {
    if (!keys[k]) continue;
    Json *found = get_path(data[l], str(keys[k]));
    if (!found) found = get_path(data[default_locale], str(keys[k]));
    if (is_text(found) && found->text.n) return found->text;
  }
  return otherwise;
}

// One of the pages in pages.h
static void make_own(const char *source, const char *output, Page *page, int l, Str title, Fields *fields) {
  Program program = {0};
  Build b = {.locale = l, .file = "a built-in page", .title = {.kind = F_TITLE}, .body = constant(S(""))};
  TemplateIn in = {str(source), "a built-in page"};
  pthread_mutex_lock(&layout_lock); // it may find missing translations
  work_out(&b, &program, read_nodes(&in, 0, NULL), NULL);
  pthread_mutex_unlock(&layout_lock);
  Buf html = {0};
  run(&program, &(Now){.page = page, .l = l, .title = title, .fields = fields}, &html);
  char *small = alloc(html.n + 1);
  write_changed(output, (Str){small, minify_html(as_str(html), small)});
}

static void make_extras(void) {
  char today[16];
  time_t now = time(NULL);
  strftime(today, sizeof(today), "%Y-%m-%d", gmtime(&now));
  if (wanted("sitemaps", 1)) make_sitemaps(str(today));

  Buf list = {0};
  for (int l = 0; l < locale_count; l++) add_char(&list, l ? ',' : '['), add_json_text(&list, locales[l]);
  add_char(&list, ']');
  Page *listed = find_page(S("404")), missing = {.key = S("404")};
  if (listed) missing = *listed;
  for (int l = 0; l < locale_count; l++) {
    if (!missing.path[l].n) missing.path[l] = text("/%.*s/404", ARG(locales[l]));
  }
  if (wanted("notFound", 1) && !missing.file[default_locale].n) {
    for (int l = 0; l < locale_count; l++) {
      Str nothing = S("The page you are looking for could not be found.");
      Field items[] = {{S("languages"), as_str(list)},
                       {S("heading"), translation(l, "404.heading", NULL, S("404 - Page Not Found"))},
                       {S("description"), translation(l, "404.description", NULL, nothing)},
                       {S("message"), translation(l, "404.message", NULL, nothing)}};
      make_own(NOT_FOUND_PAGE, text("dist/%.*s/404.html", ARG(folder_of(l))).p, &missing, l,
               translation(l, "404.title", NULL, S("404 - Page Not Found")), &(Fields){items, 4, 4});
    }
  }
  if (wanted("redirect", locale_count > 1)) {
    Buf routes = {0};
    for (int l = 0; l < locale_count; l++) {
      add_char(&routes, l ? ',' : '{'), add_json_text(&routes, locales[l]), add(&routes, S(":["));
      int some = 0;
      for (size_t i = 0; i < page_count; i++) {
        if (!pages[i].path[l].n) continue;
        if (some++) add_char(&routes, ',');
        add(&routes, S("{\"key\":")), add_json_text(&routes, pages[i].key);
        add(&routes, S(",\"path\":")), add_json_text(&routes, pages[i].path[l]), add_char(&routes, '}');
      }
      add_char(&routes, ']');
    }
    add_char(&routes, '}');
    Field items[] = {{S("languages"), as_str(list)}, {S("routes"), as_str(routes)}};
    make_own(REDIRECT_PAGE, "dist/index.html", &missing, default_locale, S("Language selection"), &(Fields){items, 2, 2});
  }
  if (wanted("webManifest", 1)) {
    Json *base = read_json("public/site.webmanifest"), *icons = get(base, S("icons"));
#define OWN(key, otherwise) (is_text(get(base, S(key))) ? get(base, S(key))->text : S(otherwise))
    for (int l = 0; l < locale_count; l++) {
      Page *home = find_page(S("index"));
      Str start = home && home->path[l].n ? home->path[l] : text("/%.*s/", ARG(locales[l]));
      Build b = {.locale = l, .file = ""};
      Buf out = {0};
      add(&out, text("{\n  \"name\": \"%.*s\",\n  \"short_name\": \"%.*s\",\n  \"description\": \"%.*s\",\n  \"start_url\": \"%.*s\",\n",
                     ARG(translation(l, "site.name", "meta.title", OWN("name", "Website"))),
                     ARG(translation(l, "site.short_name", "meta.short_title", OWN("short_name", "Website"))),
                     ARG(translation(l, "site.description", "meta.description", OWN("description", ""))), ARG(start)));
      add(&out, text("  \"display\": \"%.*s\",\n  \"background_color\": \"%.*s\",\n  \"theme_color\": \"%.*s\",\n  \"lang\": \"%.*s\",\n",
                     ARG(OWN("display", "standalone")), ARG(OWN("background_color", "#ffffff")), ARG(OWN("theme_color", "#ffffff")),
                     ARG(locales[l])));
      add(&out, text("  \"dir\": \"%.*s\",\n  \"scope\": \"%.*s\",\n  \"icons\": ", ARG(variable(&b, NULL, S("direction")).text), ARG(start)));
      if (icons && icons->type == '[') add_json(&out, icons);
      else add(&out, S("[{\"src\":\"/assets/images/favicon/android-chrome-192x192.png\",\"sizes\":\"192x192\",\"type\":\"image/png\"},"
                       "{\"src\":\"/assets/images/favicon/android-chrome-384x384.png\",\"sizes\":\"384x384\",\"type\":\"image/png\"}]"));
      add(&out, S("}\n"));
      write_changed(text("dist/%.*s/site.webmanifest", ARG(folder_of(l))).p, as_str(out));
    }
#undef OWN
  }
}

// The output in a line of STATE
static Str output_in(Str line) {
  if (line.n < 2) return S("");
  if (*line.p == '+') return text("dist/%.*s", ARG(from(line, 2)));
  const char *arrow = memmem(line.p, line.n, " < ", 3);
  return arrow ? (Str){line.p + 2, arrow - line.p - 2} : S("");
}

// ---- What the last build made: a line for each page, in STATE

#define STATE ".site/pages"

static Str page_list(void) {
  Buf list = {0};
  reserve(&list, page_count * 160);
  for (size_t i = 0; i < page_count; i++) {
    Page *page = &pages[i];
    for (int l = 0; l < locale_count; l++) {
      if (!page->file[l].n || !page->path[l].n) continue;
      add(&list, page->lists[l] ? S("L ") : S("- ")); // L: it lists other pages
      add(&list, output_of(page, l)), add(&list, S(" < ")), add(&list, page->file[l]), add_char(&list, '\n');
    }
  }
  // Links to these are left alone, so they matter to pages too
  List files = sorted_files("public", 1);
  for (size_t i = 0; i < files.count; i++) add(&list, S("+ ")), add(&list, files.items[i]), add_char(&list, '\n');
  return as_str(list);
}

static Str next_line(Str *s) {
  const char *end = memchr(s->p, '\n', s->n);
  Str line = {s->p, end ? (size_t)(end - s->p) : s->n};
  *s = from(*s, line.n + (end != NULL));
  return line;
}

// All pages are made again when one was added, renamed or removed: links to it
// change. Removed ones are deleted.
static void compare_with_last(void) {
  Buf old = {0};
  Str now = page_list();
  int known = read_into(&old, STATE, 0);
  Str a = as_str(old), b = now;
  struct stat dist;
  int changed = !known || stat("dist", &dist); // then there is nothing to compare with
  while (!changed && a.n && b.n) {
    Str x = next_line(&a), y = next_line(&b);
    changed = !x.n || !same(from(x, 1), from(y, 1));
  }
  if (changed || a.n || b.n) {
    make_all = 1;
    List outputs = {0};
    for (Str s = now; s.n;) push(&outputs, output_in(next_line(&s)));
    if (outputs.count) qsort(outputs.items, outputs.count, sizeof(Str), by_text);
    for (Str s = as_str(old); s.n;) {
      Str path = output_in(next_line(&s));
      // Only what is inside, whatever the file says
      if (!starts(path, S("dist/")) || memmem(path.p, path.n, "..", 2)) continue;
      if (outputs.count && bsearch(&path, outputs.items, outputs.count, sizeof(Str), by_text)) continue;
      if (!unlink(zero_ended(path))) printf("removed %.*s\n", ARG(path));
    }
    return;
  }
  // The same pages: which of them list others, and so change with them
  int some = 0;
  a = as_str(old);
  for (size_t i = 0; i < page_count; i++) {
    for (int l = 0; l < locale_count; l++) {
      if (pages[i].file[l].n && pages[i].path[l].n) some |= pages[i].lists[l] = *next_line(&a).p == 'L';
    }
  }
  if (!some) return;
  for (size_t i = 0; i < page_count; i++) {
    for (int l = 0; l < locale_count; l++) {
      if (!pages[i].file[l].n || (l && pages[i].file[l].p == pages[i].file[l - 1].p)) continue;
      int64_t time = modified(GLUE(S("src/pages/"), pages[i].file[l]).p);
      if (time > newest_page) newest_page = time;
    }
  }
}
