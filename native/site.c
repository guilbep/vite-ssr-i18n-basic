// site.c: builds a site with the folders of vite-ssr-i18n-basic, natively.
//
//   site [folder] [--all]
//   site dev [folder] [--port 5173]    serves it, and builds at each change
//
// Pages are .md, or .html templates. A page is left alone when it is newer than
// its source and than everything shared; --all makes them all.
#include "base.h"
#include "html.h"
#include "markdown.h"
#include "template.h"
#include <pthread.h>
#include <time.h>


#define LOCALES 16
#define THREADS 64

typedef struct {
  Str key, file[LOCALES], path[LOCALES], title[LOCALES], priority; // `file`: that language's own, or the default
  int hidden, markdown;
  char lists[LOCALES]; // whether it lists other pages
} Page;
typedef struct { Str name, value; } Field;
typedef struct { Field *items; size_t count, room; } Fields;
typedef struct { Str title, path, key; Fields data; } Item; // of a menu, or a list of pages

static Str site_url, default_layout, locales[LOCALES], bases[LOCALES];
static int locale_count, default_locale, rewrite_links = 1;
static Json *data[LOCALES];
static Page *pages;
static size_t page_count, page_room;
static int *page_index; // by key: open addressing, 0 is empty, else its place + 1
static size_t index_room;
static int64_t shared_time; // of the newest file that any page may use
static int64_t newest_page;
static int make_all;
static List asset_names, asset_texts, asset_paths;

// ---- Pages

static uint64_t hash(Str s) {
  uint64_t h = 1469598103934665603u;
  for (size_t i = 0; i < s.n; i++) h = (h ^ (unsigned char)s.p[i]) * 1099511628211u;
  return h ^ h >> 32;
}
static size_t place_of(Str key) {
  uint64_t h = hash(key);
  for (size_t i = h & (index_room - 1);; i = (i + 1) & (index_room - 1)) {
    if (!page_index[i] || same(pages[page_index[i] - 1].key, key)) return i;
  }
}
static Page *find_page(Str key) {
  int at = page_index[place_of(key)];
  return at ? &pages[at - 1] : NULL;
}
static Page *page_with(Str key) {
  if ((page_count + 1) * 2 > index_room) {
    index_room = index_room ? index_room * 2 : 1024;
    page_index = alloc(index_room * sizeof(int));
    for (size_t i = 0; i < page_count; i++) page_index[place_of(pages[i].key)] = i + 1;
  }
  size_t at = place_of(key);
  if (page_index[at]) return &pages[page_index[at] - 1];
  if (page_count == page_room) pages = realloc(pages, (page_room = page_room * 2 + 64) * sizeof(Page));
  pages[page_count] = (Page){.key = key, .hidden = 1};
  page_index[at] = ++page_count;
  return &pages[page_count - 1];
}

static void load_pages(Json *config) {
  Json *routes = get(config, S("routes"));
  for (Json *r = routes ? routes->child : NULL; r; r = r->next) {
    Json *path = get(r, S("path"));
    Page *page = page_with(text_for(get(r, S("key")), S("")));
    Json *priority = get(r, S("priority"));
    if (priority) page->priority = priority->text;
    page->hidden = is(get(r, S("hidden")), "true");
    for (int l = 0; l < locale_count; l++) {
      Str p = text_for(path, locales[l]);
      if (p.n) page->path[l] = GLUE(bases[l], p);
      page->title[l] = text_for(get(r, S("title")), locales[l]);
    }
  }
  List files = files_in("src/pages");
  for (size_t i = 0; i < files.count; i++) {
    Str key = files.items[i];
    int markdown = ends(key, S(".md")), own = -1;
    if (!markdown && !ends(key, S(".html"))) continue;
    key.n -= markdown ? 3 : 5;
    for (int l = 0; l < locale_count && own < 0; l++) {
      if (key.n > locales[l].n && ends(key, locales[l]) && key.p[key.n - locales[l].n - 1] == '.') own = l;
    }
    if (own >= 0) key.n -= locales[own].n + 1;
    Page *page = page_with(key);
    page->markdown = markdown;
    for (int l = 0; l < locale_count; l++) {
      if (own == l || (own < 0 && !page->file[l].n)) page->file[l] = files.items[i];
      if (page->path[l].p) continue;
      if (page->title[l].p) continue; // listed, without a path in this language
      page->path[l] = GLUE(bases[l], S("/"), same(key, S("index")) ? S("") : key);
    }
  }
}

static Str output_of(Page *page, int l) {
  Str p = page->path[l];
  if (starts(p, S("/"))) p = from(p, 1);
  if (ends(p, S("/"))) p.n--;
  if (!p.n) p = S("index");
  for (int i = 0; i < locale_count; i++) if (same(p, locales[i])) return GLUE(S("dist/"), p, S("/index.html"));
  return GLUE(S("dist/"), p, ends(p, S(".html")) ? S("") : S(".html"));
}

// ---- Frontmatter: `name: value`, one on each line

static Str field(Fields *fields, Str name) {
  for (size_t i = 0; i < fields->count; i++) if (same(fields->items[i].name, name)) return fields->items[i].value;
  return (Str){0};
}

// Returns where the text begins
static size_t read_fields(Str source, Fields *fields, Str file) {
  fields->count = 0;
  if (!starts(source, S("---\n"))) return 0;
  size_t at = 4;
  for (;;) {
    const char *end = memchr(source.p + at, '\n', source.n - at);
    Str line = {source.p + at, end ? (size_t)(end - source.p) - at : source.n - at};
    at += line.n + (end != NULL);
    if (same(line, S("---"))) return at;
    if (!end) return 0; // it is never closed: a line and a heading
    line = trim(line);
    if (!line.n || *line.p == '#') continue;
    const char *colon = memmem(line.p, line.n, ": ", 2);
    if (!colon) fail("src/pages/%.*s: \"%.*s\" is not `name: value`", ARG(file), ARG(line));
    Str value = trim(from(line, colon + 1 - line.p));
    if (*value.p == '"' || *value.p == '\'') {
      char quote = *value.p;
      const char *close = memchr(value.p + 1, quote, value.n - 1);
      if (!close || memchr(value.p, '\\', close - value.p) || (close + 1 < value.p + value.n && close[1] == quote)) {
        fail("src/pages/%.*s: this value is not supported: %.*s", ARG(file), ARG(value));
      }
      value = (Str){value.p + 1, close - value.p - 1};
    } else {
      const char *comment = memmem(value.p, value.n, " #", 2);
      if (comment) value = trim((Str){value.p, comment - value.p});
      if (value.n && strchr("[{|>&*!%@`", *value.p)) {
        fail("src/pages/%.*s: this value is not supported: %.*s", ARG(file), ARG(value));
      }
    }
    if (fields->count == fields->room) {
      fields->items = realloc(fields->items, (fields->room = fields->room * 2 + 8) * sizeof(Field));
    }
    fields->items[fields->count++] = (Field){{line.p, colon - line.p}, value};
  }
}

// From the frontmatter, or else the first `# heading`
static Str title_of(Fields *fields, Str body, Str otherwise) {
  Str title = field(fields, S("title"));
  if (title.p) return title;
  const char *p = body.p, *end = body.p + body.n;
  while (p && p < end) {
    const char *stop = memchr(p, '\n', end - p);
    Str line = {p, (stop ? stop : end) - p};
    if (line.n > 1 && *p == '#' && blank(p[1]) && trim(from(line, 1)).n) return trim(from(line, 1));
    p = stop ? stop + 1 : NULL;
  }
  return otherwise;
}

typedef struct { Item *items; size_t count; } Items;

// The newest first by their date, then by name
static int by_date(const void *a, const void *b) {
  Item *x = (Item *)a, *y = (Item *)b;
  int order = compare(field(&y->data, S("date")), field(&x->data, S("date")));
  return order ? order : compare(x->key, y->key);
}
static Items pages_in(Str folder, int l) {
  Items list = {alloc((page_count + 1) * sizeof(Item)), 0};
  Str prefix = text("%.*s/", ARG(folder));
  for (size_t i = 0; i < page_count; i++) {
    Page *page = &pages[i];
    if (!page->markdown || !page->file[l].n || !starts(page->key, prefix)) continue;
    Buf b = {0};
    read_into(&b, GLUE(S("src/pages/"), page->file[l]).p, 1);
    Item item = {.key = page->key, .path = page->path[l]};
    size_t at = read_fields(as_str(b), &item.data, page->file[l]);
    item.title = title_of(&item.data, from(as_str(b), at), page->key);
    list.items[list.count++] = item;
  }
  qsort(list.items, list.count, sizeof(Item), by_date);
  return list;
}

// ---- Working out templates for a language

typedef struct {
  int locale;
  const char *file;
  Value title, body;
  Str layout;
  int lists_pages; // depends on other pages
  int depth;
  Program *inner;  // what `raw body` is, when it is another template
  size_t barrier;
} Build;

static List names; static Node **nodes; // templates that were read
static Node *template(const char *folder, Str name) {
  Str path = text("src/%s/%.*s.html", folder, ARG(name));
  for (size_t i = 0; i < names.count; i++) if (same(names.items[i], path)) return nodes[i];
  Buf b = {0};
  if (!read_into(&b, path.p, 1)) fail("there is no %s", path.p);
  TemplateIn in = {as_str(b), path.p};
  push(&names, path);
  nodes = realloc(nodes, names.count * sizeof(Node *));
  size_t at = names.count - 1;
  nodes[at] = NULL;
  Node *read = read_nodes(&in, 0, NULL);
  return nodes[at] = read;
}

static Value constant(Str s) { return (Value){.text = s}; }
static Value evaluate(Build *b, Var *vars, Str source);

static List untranslated; // messages
static void missing_translation(int l, Str key, const char *file, int shown) {
  Str message = text("src/data/%.*s.json has no \"%.*s\": ", ARG(locales[l]), ARG(key));
  for (size_t i = 0; i < untranslated.count; i++) if (starts(untranslated.items[i], message)) return;
  if (shown) push(&untranslated, text("%.*s%s shows the \"%.*s\" text", ARG(message), file, ARG(locales[default_locale])));
  else push(&untranslated, text("%.*s%s shows the key", ARG(message), file));
}

static Value variable(Build *b, Var *vars, Str name) {
  Str rest = {0};
  const char *dot = memchr(name.p, '.', name.n);
  if (dot) rest = from(name, dot + 1 - name.p), name.n = dot - name.p;
  for (Var *v = vars; v; v = v->up) {
    if (!same(v->name, name)) continue;
    if (v->value.kind != THING) return v->value;
    Item *item = v->value.thing;
    if (same(rest, S("title"))) return constant(item->title);
    if (same(rest, S("path"))) return constant(item->path);
    if (same(rest, S("key"))) return constant(item->key);
    return constant(field(&item->data, rest));
  }
  if (same(name, S("page"))) {
    if (same(rest, S("key"))) return (Value){.kind = F_KEY};
    if (same(rest, S("path"))) return (Value){.kind = F_PATH};
    if (same(rest, S("section"))) return (Value){.kind = F_SECTION};
    return (Value){.kind = F_DATA, .text = rest};
  }
  if (same(name, S("title"))) return b->title;
  if (same(name, S("body"))) return b->body;
  if (same(name, S("locale"))) return constant(locales[b->locale]);
  if (same(name, S("default"))) return constant(locales[default_locale]);
  if (same(name, S("direction"))) {
    int l = b->locale;
    return constant(same(locales[l], S("ar")) || same(locales[l], S("he")) || same(locales[l], S("fa")) || same(locales[l], S("ur"))
                      ? S("rtl") : S("ltr"));
  }
  fail("%s: there is no \"%.*s\"", b->file, ARG(name));
  return constant(S(""));
}

static Str known(Build *b, Value v, Str what) {
  if (v.kind != CONSTANT) fail("%s: %.*s has to be the same on all pages", b->file, ARG(what));
  return v.text;
}
static int locale_named(Build *b, Str name) {
  for (int l = 0; l < locale_count; l++) if (same(locales[l], name)) return l;
  fail("%s: there is no language \"%.*s\"", b->file, ARG(name));
  return 0;
}

static Str replace_all(Str s, Str what, Str by) {
  Buf b = {0};
  const char *at;
  while (s.n && (at = memmem(s.p, s.n, what.p, what.n))) {
    add(&b, (Str){s.p, at - s.p});
    add(&b, by);
    s = from(s, at + what.n - s.p);
  }
  add(&b, s);
  return as_str(b);
}

// `languages.[l]` or `?lang=[locale]`: a value that is known, inside other text
static Str expand(Build *b, Var *vars, Str s) {
  Buf out = {0};
  if (!memchr(s.p, '[', s.n)) return s;
  for (size_t i = 0; i < s.n; i++) {
    const char *close = s.p[i] == '[' ? memchr(s.p + i, ']', s.n - i) : NULL;
    Str name = {s.p + i + 1, close ? (size_t)(close - s.p) - i - 1 : 0};
    int found = same(name, S("locale"));
    for (Var *v = vars; v && !found; v = v->up) found = same(v->name, name);
    if (found) {
      add(&out, known(b, variable(b, vars, name), name));
      i += name.n + 1;
    } else {
      add_char(&out, s.p[i]);
    }
  }
  return as_str(out);
}

static Value evaluate(Build *b, Var *vars, Str source) {
  Str rest = source, verb = word(&rest);
  if (verb.n > 1 && (*verb.p == '\'' || *verb.p == '"')) return constant(expand(b, vars, (Str){verb.p + 1, verb.n - 2}));
  if (!rest.n) return variable(b, vars, verb);
  if (same(verb, S("t"))) {
    Str key = expand(b, vars, word(&rest));
    Json *found = get_path(data[b->locale], key);
    if (!found) {
      found = get_path(data[default_locale], key);
      missing_translation(b->locale, key, b->file, is_text(found));
    }
    Str s = is_text(found) ? found->text : key;
    while (rest.n) {
      Str pair = word(&rest);
      const char *equals = memchr(pair.p, '=', pair.n);
      if (!equals) fail("%s: name='value' expected in {{ %.*s }}", b->file, ARG(source));
      Str value = from(pair, equals + 1 - pair.p);
      s = replace_all(s, text("{{%.*s}}", (int)(equals - pair.p), pair.p), known(b, evaluate(b, vars, value), value));
    }
    return constant(s);
  }
  if (same(verb, S("url"))) {
    Page *page = find_page(rest);
    if (!page || !page->path[b->locale].n) fail("%s: there is no page \"%.*s\"", b->file, ARG(rest));
    return constant(page->path[b->locale]);
  }
  if (same(verb, S("here"))) {
    Str name = rest;
    for (Var *v = vars; v; v = v->up) if (same(v->name, rest)) name = known(b, v->value, rest);
    if (same(rest, S("default"))) name = locales[default_locale];
    return (Value){.kind = F_HERE, .locale = locale_named(b, name)};
  }
  if (same(verb, S("full"))) {
    Value v = evaluate(b, vars, rest);
    if (v.kind == CONSTANT) v.text = text("%.*s%.*s", ARG(site_url), ARG(v.text));
    else v.prefix = site_url;
    return v;
  }
  if (same(verb, S("upper"))) {
    Str s = known(b, evaluate(b, vars, rest), rest);
    char *copy = zero_ended(s);
    for (size_t i = 0; i < s.n; i++) if (copy[i] >= 'a' && copy[i] <= 'z') copy[i] -= 32;
    return constant((Str){copy, s.n});
  }
  if (same(verb, S("asset")) || same(verb, S("inline"))) {
    for (size_t i = 0; i < asset_names.count; i++) {
      if (same(asset_names.items[i], rest)) return constant(same(verb, S("asset")) ? asset_paths.items[i] : asset_texts.items[i]);
    }
    fail("%s: there is no asset %.*s", b->file, ARG(rest));
  }
  fail("%s: {{ %.*s }} is not understood", b->file, ARG(source));
  return constant(S(""));
}

static int is_true(Str s) { return s.n && !same(s, S("false")) && !same(s, S("null")); }

static void work_out(Build *b, Program *out, Node *node, Var *vars) {
  if (++b->depth > 100) fail("%s: templates include each other", b->file);
  for (; node; node = node->next) {
    switch (node->type) {
      case TEXT:
        add_text(out, node->text, &b->barrier);
        break;
      case PUT: {
        Str rest = node->text, raw = word(&rest);
        int is_raw = same(raw, S("raw")) && rest.n;
        if (same(raw, S("body")) && same(word(&rest), S("with"))) { // {{ body with posts at '<!-- posts -->' }}
          Str partial = word(&rest);
          if (!same(word(&rest), S("at")) || !rest.n || b->inner) fail("%s: {{ %.*s }} is not understood", b->file, ARG(node->text));
          Program part = {0};
          size_t barrier = b->barrier;
          b->barrier = 0;
          work_out(b, &part, template("partials", partial), vars);
          b->barrier = barrier;
          if (part.count > 1 || (part.count && part.ops[0].type != O_TEXT)) fail("%s: %.*s has to be the same on all pages", b->file, ARG(partial));
          Value body = b->body;
          body.text = evaluate(b, vars, rest).text; // where
          body.prefix = part.count ? part.ops[0].a.text : S(""); // what
          add_op(out, (Op){.type = O_RAW, .a = body});
          break;
        }
        Value v = evaluate(b, vars, is_raw ? rest : node->text);
        if (v.kind == THING) fail("%s: {{ %.*s }} is not a text", b->file, ARG(node->text));
        if (v.kind == F_BODY && b->inner) { // the other template goes here
          size_t shift = out->count;
          for (size_t i = 0; i < b->inner->count; i++) {
            Op op = b->inner->ops[i];
            op.to += shift;
            add_op(out, op);
          }
          b->barrier = out->count;
        } else if (v.kind == CONSTANT) {
          Buf escaped = {0};
          if (!is_raw) add_escaped(&escaped, v.text);
          add_text(out, is_raw ? v.text : as_str(escaped), &b->barrier);
        } else {
          add_op(out, (Op){.type = is_raw ? O_RAW : O_PUT, .a = v});
        }
        break;
      }
      case IF: {
        Str a = node->text, with = {0};
        int differs = 0;
        const char *sign = memmem(a.p, a.n, " == ", 4);
        if (!sign && (sign = memmem(a.p, a.n, " != ", 4))) differs = 1;
        if (sign) with = trim(from(a, sign + 4 - a.p)), a = trim((Str){a.p, sign - a.p});
        Value x = evaluate(b, vars, a), y = with.n ? evaluate(b, vars, with) : (Value){0};
        if (x.kind == CONSTANT && y.kind == CONSTANT) {
          int yes = with.n ? same(x.text, y.text) != differs : is_true(x.text);
          work_out(b, out, yes ? node->then : node->otherwise, vars);
          break;
        }
        size_t unless = out->count;
        add_op(out, (Op){.type = O_UNLESS, .a = x, .b = y, .differs = with.n ? differs : 2});
        b->barrier = out->count;
        work_out(b, out, node->then, vars);
        if (node->otherwise) {
          size_t jump = out->count;
          add_op(out, (Op){.type = O_JUMP});
          out->ops[unless].to = b->barrier = out->count;
          work_out(b, out, node->otherwise, vars);
          out->ops[jump].to = b->barrier = out->count;
        } else {
          out->ops[unless].to = b->barrier = out->count;
        }
        break;
      }
      case EACH: {
        Str rest = node->text, what = word(&rest);
        if (same(what, S("languages"))) {
          for (int l = 0; l < locale_count; l++) {
            Var var = {node->name, constant(locales[l]), vars};
            work_out(b, out, node->then, &var);
          }
        } else if (same(what, S("menu"))) {
          for (size_t i = 0; i < page_count; i++) {
            Page *page = &pages[i];
            if (page->hidden || !page->path[b->locale].n) continue;
            Item *item = alloc(sizeof(Item));
            *item = (Item){.title = page->title[b->locale], .path = page->path[b->locale], .key = page->key};
            Var var = {node->name, {.kind = THING, .thing = item}, vars};
            work_out(b, out, node->then, &var);
          }
        } else if (same(what, S("pages"))) {
          Items list = pages_in(rest, b->locale);
          b->lists_pages = 1;
          for (size_t i = 0; i < list.count; i++) {
            Var var = {node->name, {.kind = THING, .thing = &list.items[i]}, vars};
            work_out(b, out, node->then, &var);
          }
        } else {
          fail("%s: {{ each }} goes through languages, menu or pages, not \"%.*s\"", b->file, ARG(what));
        }
        break;
      }
      case INCLUDE:
        work_out(b, out, template("partials", node->text), vars);
        break;
      case LAYOUT:
        b->layout = node->text;
        break;
      case TITLE_IS:
        b->title = evaluate(b, vars, node->text);
        break;
    }
  }
  b->depth--;
}

// A template of pages in this language, inside its layouts
typedef struct { Str name; int locale, lists_pages; Program program; struct Plan *plan; } Worked;
static struct Plan *make_plan(Program *program, int l);
static Program with_layouts(Str layout, int l, Program *inner, Value title, int *lists_pages) {
  Program program = {0};
  Build b = {.locale = l, .title = title, .body = {.kind = F_BODY}, .inner = inner};
  b.file = text("src/layouts/%.*s.html", ARG(layout)).p;
  work_out(&b, &program, template("layouts", layout), NULL);
  *lists_pages |= b.lists_pages;
  if (!b.layout.n) return program;
  static int depth;
  if (++depth > 20) fail("%s: layouts are inside each other", b.file);
  Program inside = program;
  program = with_layouts(b.layout, l, &inside, b.title, lists_pages);
  depth--;
  return program;
}

static Worked **layouts;
static size_t layout_count;
static pthread_mutex_t layout_lock = PTHREAD_MUTEX_INITIALIZER;
static Worked *layout_for(Str name, int l) {
  pthread_mutex_lock(&layout_lock);
  Worked *found = NULL;
  for (size_t i = 0; i < layout_count && !found; i++) {
    if (layouts[i]->locale == l && same(layouts[i]->name, name)) found = layouts[i];
  }
  if (!found) {
    found = alloc(sizeof(Worked));
    *found = (Worked){.name = text("%.*s", ARG(name)), .locale = l};
    found->program = with_layouts(found->name, l, NULL, (Value){.kind = F_TITLE}, &found->lists_pages);
    found->plan = make_plan(&found->program, l);
    layouts = realloc(layouts, (layout_count + 1) * sizeof(*layouts));
    layouts[layout_count++] = found;
  }
  pthread_mutex_unlock(&layout_lock);
  return found;
}

// ---- Making a page

// What a page's Markdown became
typedef struct {
  Buf html;       // minified
  int is_ready;   // can be put in a Plan
  struct Link { size_t at, size; int is_href; } *links;
  size_t count, room;
  Buf plain;      // as the converter wrote it
  int has_plain;
} Text;

typedef struct {
  Buf source, html, small;
  Text text;
  List links; // to check: the path, the link as written, the page that has it
  Fields fields;
  Markdown *markdown;
  int made, same, planned, makes_extras;
} Worker;
typedef struct { Page *page; int l; Str title, body; Fields *fields; } Now;

static void put(Buf *out, Value *v, Now *now, int raw) {
  Str s = v->text;
  if (v->kind == F_BODY && s.n) {
    Str body = now->body;
    const char *at = memmem(body.p, body.n, s.p, s.n);
    add(out, at ? (Str){body.p, at - body.p} : body);
    if (at) add(out, v->prefix), add(out, from(body, at + s.n - body.p));
    return;
  }
  switch (v->kind) {
    case F_TITLE: s = now->title; break;
    case F_BODY: s = now->body; break;
    case F_KEY: s = now->page->key; break;
    case F_PATH: s = now->page->path[now->l]; break;
    case F_HERE: s = now->page->path[v->locale]; break;
    case F_DATA: s = field(now->fields, v->text); break;
    case F_SECTION: {
      s = now->page->key;
      const char *slash = memchr(s.p, '/', s.n);
      if (slash) s.n = slash - s.p;
      break;
    }
    default: break;
  }
  if (raw) add(out, v->prefix), add(out, s);
  else add_escaped(out, v->prefix), add_escaped(out, s);
}

static void run(Program *program, Now *now, Buf *out) {
  static PER_THREAD Buf x, y;
  for (size_t i = 0; i < program->count; i++) {
    Op *op = &program->ops[i];
    switch (op->type) {
      case O_TEXT: add(out, op->a.text); break;
      case O_PUT: put(out, &op->a, now, 0); break;
      case O_RAW: put(out, &op->a, now, 1); break;
      case O_JUMP: i = op->to - 1; break;
      case O_UNLESS:
        x.n = y.n = 0;
        put(&x, &op->a, now, 1);
        put(&y, &op->b, now, 1);
        if (!(op->differs == 2 ? is_true(as_str(x)) : same(as_str(x), as_str(y)) != op->differs)) i = op->to - 1;
        break;
    }
  }
}

// `a/b/../c` => `a/c`, without a slash first
static Str joined(Str folder, Str path) {
  Str parts[64];
  int n = 0;
  Str both = GLUE(folder, S("/"), path);
  int slash = ends(both, S("/")) || ends(both, S("/.")) || ends(both, S("/.."));
  while (both.n) {
    const char *end = memchr(both.p, '/', both.n);
    Str part = {both.p, end ? (size_t)(end - both.p) : both.n};
    both = from(both, part.n + (end != NULL));
    if (!part.n || same(part, S("."))) continue;
    if (same(part, S(".."))) { n -= n > 0; continue; }
    if (n < 64) parts[n++] = part;
  }
  Buf b = {0};
  for (int i = 0; i < n; i++) {
    if (i) add_char(&b, '/');
    add(&b, parts[i]);
  }
  if (slash && n) add_char(&b, '/');
  return as_str(b);
}

// The file name that a URL path stands for: `my%20file.pdf` is "my file.pdf"
static Str decoded(Str path) {
  Buf b = {0};
  path = replace_all(path, S("&amp;"), S("&"));
  for (size_t i = 0; i < path.n; i++) {
    unsigned code;
    if (path.p[i] == '%' && i + 2 < path.n && sscanf((char[]){path.p[i + 1], path.p[i + 2], 0}, "%2x", &code) == 1) {
      add_char(&b, code), i += 2;
    } else {
      add_char(&b, path.p[i]);
    }
  }
  return as_str(b);
}

// A link as rewriteLinksWithRoutes() in locale-utils.js makes it
static void put_link(Buf *out, Str link, Page *page, int l, int is_href) {
  Str base = bases[l];
  if (ends(base, S("/"))) base.n--;
  size_t n = 0;
  if (link.n && letter(*link.p)) {
    while (n < link.n && (letter(link.p[n]) || (link.p[n] >= '0' && link.p[n] <= '9') || strchr("+.-", link.p[n]))) n++;
  }
  int final = !link.n || (n && n < link.n && link.p[n] == ':') || strchr("#?", *link.p) || starts(link, S("//")) ||
              starts(link, S("/assets/"));
  for (int i = 0; i < locale_count && !final; i++) {
    final = bases[i].n && starts(link, bases[i]) && (link.n == bases[i].n || link.p[bases[i].n] == '/');
  }
  if (!final && *link.p == '/') {
    size_t end = 0;
    while (end < link.n && !strchr("?#", link.p[end])) end++;
    final = modified(text("public%.*s", ARG(decoded((Str){link.p, end}))).p) != 0;
  }
  if (final) { add(out, link); return; }
  size_t end = 0;
  while (end < link.n && !strchr("?#", link.p[end])) end++;
  Str folder = page->key, path = {link.p, end}, key = path;
  while (folder.n && folder.p[folder.n - 1] != '/') folder.n--;
  if (is_href) {
    if (starts(key, S("/"))) key = from(key, 1);
    if (ends(key, S(".html"))) key.n -= 5;
    Page *to = *link.p == '/' ? NULL : find_page(joined(folder, key));
    if (!to || !to->path[l].n) to = find_page(key);
    if (to && to->path[l].n) {
      add(out, to->path[l]);
      add(out, from(link, end));
      return;
    }
  }
  add(out, base);
  add_char(out, '/');
  if (*link.p == '/') {
    while (link.n && *link.p == '/') link = from(link, 1);
    add(out, link);
    return;
  }
  Str whole = joined(folder, path);
  for (size_t i = 0; i < whole.n; i++) {
    unsigned char c = whole.p[i];
    if (c >= 0x80 || c == ' ' || c == '`' || c == '{' || c == '}' || c == '^') add(out, text("%%%02X", c));
    else add_char(out, c);
  }
  add(out, from(link, end));
}

// Pages by path: open addressing, as page_index
static int *path_index;
static size_t path_room;
static size_t place_of_path(Str path) {
  uint64_t h = hash(path);
  for (size_t i = h & (path_room - 1);; i = (i + 1) & (path_room - 1)) {
    if (!path_index[i] || same(pages[(path_index[i] - 1) / LOCALES].path[(path_index[i] - 1) % LOCALES], path)) return i;
  }
}
static void index_paths(void) {
  for (path_room = 64; path_room < page_count * locale_count * 2;) path_room *= 2;
  path_index = alloc(path_room * sizeof(int));
  for (size_t i = 0; i < page_count; i++) {
    for (int l = 0; l < locale_count; l++) {
      if (pages[i].file[l].n && pages[i].path[l].n) path_index[place_of_path(pages[i].path[l])] = i * LOCALES + l + 1;
    }
  }
}

static void check_link(Worker *w, Str url, Str link, Page *page, int l) {
  if (!url.n || *url.p != '/' || (url.n > 1 && url.p[1] == '/')) return; // another site, or this page
  size_t n = 0;
  while (n < url.n && url.p[n] != '?' && url.p[n] != '#') n++;
  url.n = n;
  if (path_index[place_of_path(url)]) return;
  // Not a page: looked at once all is made
  for (size_t i = w->links.count; i >= 3 && i + 96 > w->links.count; i -= 3) if (same(w->links.items[i - 3], url)) return;
  push(&w->links, (Str){zero_ended(url), url.n});
  push(&w->links, (Str){zero_ended(link), link.n});
  push(&w->links, page->file[l]);
}

static void put_url(Worker *w, Buf *out, Str link, Page *page, int l, int is_href) {
  size_t at = out->n;
  put_link(out, link, page, l, is_href);
  check_link(w, (Str){out->p + at, out->n - at}, link, page, l);
}

static void rewrite(Worker *w, Page *page, int l, Str name) {
  Buf *html = &w->html, *to = &w->small;
  const char *p = html->p, *end = p + html->n, *at;
  to->n = 0;
  while (p < end && (at = memmem(p, end - p, name.p, name.n))) {
    at += name.n;
    add(to, (Str){p, at - p});
    const char *close = memchr(at, '"', end - at);
    if (!close) { p = at; break; }
    put_url(w, to, (Str){at, close - at}, page, l, *name.p == 'h');
    p = close;
  }
  add(to, (Str){p, end - p});
  Buf swap = *html;
  *html = *to;
  *to = swap;
}

// While pages are made there is no STATE: if the build stops half way, the next
// one makes them all
static void drop_state(void), make_extras(void);
#include "plan.h"
static void make_page(Worker *w, Page *page) {
  Str read = {0}, source = {0};
  for (int l = 0; l < locale_count; l++) {
    if (!page->file[l].n || !page->path[l].n) continue;
    char input[4096];
    snprintf(input, sizeof(input), "src/pages/%.*s", ARG(page->file[l]));
    Str output = output_of(page, l);
    if (!make_all) {
      int64_t made = modified(output.p);
      if (made > shared_time && made > modified(input) && !(page->lists[l] && made <= newest_page)) { w->same++; continue; }
    }
    if (!w->made) drop_state();
    w->made++;
    Now now = {.page = page, .l = l, .fields = &w->fields};
    Program *program, own = {0};
    Plan *plan = NULL;
    if (page->markdown) {
      // Languages mostly share the text: it is parsed once
      if (!same(read, page->file[l])) {
        read = page->file[l];
        w->source.n = 0;
        if (!read_into(&w->source, input, MD_SLACK)) fail("%s is gone", input);
        source = as_str(w->source);
        source = from(source, read_fields(source, &w->fields, read));
        if (source.n && source.p[source.n - 1] != '\n') ((char *)source.p)[source.n++] = '\n';
        convert(w, source);
      }
      now.title = title_of(&w->fields, source, page->key);
      Str layout = field(&w->fields, S("layout"));
      Worked *worked = layout_for(layout.n ? layout : default_layout, l);
      program = &worked->program;
      plan = worked->plan;
      page->lists[l] = worked->lists_pages;
    } else {
      pthread_mutex_lock(&layout_lock); // shares the templates
      Str name = page->file[l];
      name.n -= 5;
      Build b = {.locale = l, .file = input, .title = constant(page->key), .body = constant(S(""))};
      work_out(&b, &own, template("pages", name), NULL);
      int lists = b.lists_pages;
      if (b.layout.n) own = with_layouts(b.layout, l, &(Program){own.ops, own.count, own.room}, b.title, &lists);
      page->lists[l] = lists;
      pthread_mutex_unlock(&layout_lock);
      w->fields.count = 0;
      program = &own;
    }
    int ready = plan && follow(plan, w, &now);
#ifdef CHECK_PLANS // both ways
    Str planned = ready ? GLUE(as_str(w->small)) : S("");
    {
#else
    if (!ready) {
#endif
      if (page->markdown) now.body = plain_html(w, source);
      w->html.n = 0;
      run(program, &now, &w->html);
      if (rewrite_links) {
        rewrite(w, page, l, S("href=\""));
        rewrite(w, page, l, S("src=\""));
      }
      w->small.n = 0;
      reserve(&w->small, w->html.n + 1);
      w->small.n = minify_html(as_str(w->html), w->small.p);
    }
#ifdef CHECK_PLANS
    if (ready && !same(planned, as_str(w->small))) fail("%s: the plan gives\n%.*s\ninstead of\n%.*s", output.p, ARG(planned), ARG(as_str(w->small)));
    if (ready) w->planned++;
#endif
    write_file(output.p, as_str(w->small));
  }
}

static size_t next_page;
static pthread_mutex_t next_lock = PTHREAD_MUTEX_INITIALIZER;
static void *work(void *arg) {
  Worker *w = arg;
  w->markdown = md_new();
  if (w->makes_extras) make_extras();
  for (;;) {
    pthread_mutex_lock(&next_lock);
    size_t at = next_page;
    next_page += 16;
    pthread_mutex_unlock(&next_lock);
    if (at >= page_count) return NULL;
    for (size_t i = at; i < at + 16 && i < page_count; i++) make_page(w, &pages[i]);
  }
}

// ---- The site

static void shared(const char *path) {
  int64_t time = modified(path);
  if (time > shared_time) shared_time = time;
}
static void shared_folder(const char *folder) {
  List list = files_in(folder);
  for (size_t i = 0; i < list.count; i++) shared(text("%s/%.*s", folder, ARG(list.items[i])).p);
}

#include "extras.h"
#include "checks.h"

static void drop_state(void) { unlink(STATE); }

static void copy_public(void) {
  List list = sorted_files("public", 1);
  for (size_t i = 0; i < list.count; i++) {
    if (memmem(list.items[i].p, list.items[i].n, "site.webmanifest", 16) && wanted("webManifest", 1)) continue;
    const char *source = text("public/%.*s", ARG(list.items[i])).p, *copy = text("dist/%.*s", ARG(list.items[i])).p;
    if (!make_all && modified(copy) >= modified(source)) continue;
    Buf b = {0};
    read_into(&b, source, 0);
    write_file(copy, as_str(b));
  }
}

// Files with their hash in the name: images and the like, copied as they are
static void copy_assets(const char *folder, const char *to) {
  List list = files_in(text("src/assets/%s", folder).p);
  for (size_t i = 0; i < list.count; i++) {
    Str name = list.items[i], file = name;
    const char *slash = memrchr(name.p, '/', name.n), *dot = memrchr(name.p, '.', name.n);
    if (!dot || (slash && slash > dot)) continue;
    if (slash && !strcmp(folder, "images")) file = from(name, slash + 1 - name.p);
    Buf b = {0};
    read_into(&b, text("src/assets/%s/%.*s", folder, ARG(name)).p, 0);
    if (same((Str){dot, name.p + name.n - dot}, S(".js"))) {
      Str small = minify_js(as_str(b));
      b = (Buf){(char *)small.p, small.n, 0};
    }
    Str extension = {dot, name.p + name.n - dot};
    Str path = text("/assets/%s/%.*s.%.*s%.*s", to, (int)(dot - file.p), file.p, ARG(short_hash(as_str(b))), ARG(extension));
    push(&asset_names, text("/assets/%s/%.*s", to, ARG(file)));
    push(&asset_texts, as_str(b));
    push(&asset_paths, path);
    const char *output = text("dist%.*s", ARG(path)).p;
    if (make_all || !modified(output)) write_file(output, as_str(b));
  }
}

// A stylesheet after those it imports, each once
static void add_css(Buf *out, List *seen, Str path) {
  for (size_t i = 0; i < seen->count; i++) if (same(seen->items[i], path)) return;
  push(seen, path);
  Buf b = {0}, own = {0};
  if (!read_into(&b, zero_ended(path), 0)) return;
  Str css = as_str(b), folder = path;
  while (folder.n && folder.p[folder.n - 1] != '/') folder.n--;
  const char *at;
  while (css.n && (at = memmem(css.p, css.n, "@import", 7))) {
    Str rest = from(css, at + 7 - css.p);
    size_t i = 0;
    while (i < rest.n && blank(rest.p[i])) i++;
    int url = i && starts(from(rest, i), S("url("));
    if (url) i += 4;
    const char *close = i && i < rest.n && (rest.p[i] == '"' || rest.p[i] == '\'') ? rest.p + i + 1 : NULL;
    while (close && close < rest.p + rest.n && *close != '"' && *close != '\'' && *close != '\n') close++;
    if (!close || close == rest.p + rest.n || *close == '\n') { // something else
      add(&own, (Str){css.p, rest.p - css.p});
      css = rest;
      continue;
    }
    Str name = {rest.p + i + 1, close - rest.p - i - 1};
    add(&own, (Str){css.p, at - css.p});
    css = from(rest, close + 1 - rest.p);
    if (url && starts(css, S(")"))) css = from(css, 1);
    if (starts(css, S(";"))) css = from(css, 1);
    if (!starts(name, S("http")) && !starts(name, S("/"))) add_css(out, seen, joined(folder, name));
  }
  add(&own, css);
  add_char(&own, '\n');
  add(out, as_str(own));
}

static void make_css(void) {
  List list = files_in("src/assets/css");
  for (size_t i = 0; i < list.count; i++) {
    Str name = list.items[i];
    if (!ends(name, S(".css"))) continue;
    Buf b = {0};
    List seen = {0};
    add_css(&b, &seen, text("src/assets/css/%.*s", ARG(name)));
    Str css = minify_css(as_str(b));
    Str path = text("/assets/styles/%.*s.%.*s.css", (int)name.n - 4, name.p, ARG(short_hash(css)));
    push(&asset_names, text("/assets/styles/%.*s", ARG(name)));
    push(&asset_texts, css);
    push(&asset_paths, path);
    const char *output = text("dist%.*s", ARG(path)).p;
    if (make_all || !modified(output)) write_file(output, css);
  }
}


static void write_manifest(void) {
  Buf b = {0};
  add(&b, S("{"));
  for (size_t i = 0; i < asset_names.count; i++) {
    add(&b, i ? S(",\n  ") : S("\n  "));
    add_json_text(&b, asset_names.items[i]), add(&b, S(": ")), add_json_text(&b, asset_paths.items[i]);
  }
  add(&b, asset_names.count ? S("\n}") : S("}"));
  write_changed("dist/asset-manifest.json", as_str(b));
}

#include "dev.h"

static int build(void) { // returns what the program does
  struct timespec start, stop;
  clock_gettime(CLOCK_MONOTONIC, &start);
  md_start();
  Json *config = read_json("routes.config.json"), *site = settings = read_json("site.json");
  if (!config) fail("there is no routes.config.json here");
  site_url = text_for(get(site, S("siteUrl")), S(""));
  default_layout = text_for(get(site, S("layout")), S(""));
  if (!default_layout.n) default_layout = S("main");
  rewrite_links = !is(get(site, S("rewriteLinks")), "false");
  Json *base = get(config, S("basePath"));
  for (Json *b = base ? base->child : NULL; b; b = b->next) {
    if (locale_count == LOCALES) fail("no more than %d languages", LOCALES);
    locales[locale_count] = b->key;
    bases[locale_count] = b->text;
    data[locale_count++] = read_json(text("src/data/%.*s.json", ARG(b->key)).p);
  }
  if (!locale_count) fail("routes.config.json has no basePath");
  Str first = text_for(get(site, S("defaultLocale")), S(""));
  for (int l = 0; l < locale_count; l++) if (same(locales[l], first)) default_locale = l;

  shared("routes.config.json");
  shared("site.json");
  shared("/proc/self/exe");
  shared_folder("src/data");
  shared_folder("src/layouts");
  shared_folder("src/partials");
  shared_folder("src/assets");
  load_pages(config);
  index_paths();
  compare_with_last();
  copy_public();
  make_css();
  copy_assets("js", "js");
  copy_assets("images", "images");
  copy_assets("markdown", "markdown");
  write_manifest();

#ifdef __TINYC__
  long cores = 1;
#else
  long cores = sysconf(_SC_NPROCESSORS_ONLN);
#endif
  int threads = cores < 1 ? 1 : cores > THREADS ? THREADS : (int)cores;
  if ((size_t)threads > page_count / 16 + 1) threads = page_count / 16 + 1;
  static Worker workers[THREADS];
  pthread_t ids[THREADS];
  workers[0].makes_extras = 1;
  for (int i = 1; i < threads; i++) if (pthread_create(&ids[i], NULL, work, &workers[i])) fail("cannot start a thread");
  work(&workers[0]);
  int made = 0, unchanged = 0;
  for (int i = 0; i < threads; i++) {
    if (i) pthread_join(ids[i], NULL);
    made += workers[i].made;
    unchanged += workers[i].same;
  }
  int problems = report(workers, threads);
  if (problems) drop_state(); // the next build reports them again
  else if (made || make_all) write_file(STATE, page_list());
  clock_gettime(CLOCK_MONOTONIC, &stop);
  printf("%d pages made, %d unchanged, in %.1f ms\n", made, unchanged,
         (stop.tv_sec - start.tv_sec) * 1e3 + (stop.tv_nsec - start.tv_nsec) / 1e6);
#ifdef CHECK_PLANS
  int planned = 0;
  for (int i = 0; i < threads; i++) planned += workers[i].planned;
  printf("%d of them by a plan\n", planned);
#endif
  return problems && same(text_for(get(settings, S("checks")), S("")), S("error"));
}

int main(int argc, char **argv) {
  int is_dev = 0, port = 5173;
  const char *folder = ".";
  for (int i = 1; i < argc; i++) {
    if (!strcmp(argv[i], "--all")) make_all = 1;
    else if (i == 1 && !strcmp(argv[i], "dev")) is_dev = 1;
    else if (!strcmp(argv[i], "--port") && i + 1 < argc) port = atoi(argv[++i]);
    else if (argv[i][0] == '-') fail("usage: site [dev] [folder] [--all] [--port 5173]");
    else folder = argv[i];
  }
  if (chdir(folder)) fail("%s: %s", folder, strerror(errno));
  return is_dev ? serve(port) : build();
}
