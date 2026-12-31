// template.h: the templates.
//
//   {{ title }}  {{ raw body }}              a value, escaped or as it is
//   {{ t nav.pages }}                        a translation; {{ t about.0 name='x' }} fills {{name}} in it
//   {{ url about }}  {{ here fr }}           a page's path; this page in another language
//   {{ full here fr }}                       with the site's address
//   {{ asset /assets/styles/site.css }}      the hashed path; `inline` for the content
//   {{ if a == b }} … {{ else }} … {{ end }} also `!=`, or a value alone
//   {{ each l in languages }} … {{ end }}    also `menu`, and `pages blog`
//   {{ body with posts at '<!-- posts -->' }} the body, with a partial in place of a mark
//   {{ include header }}  {{ layout main }}  {{ title = t home.title }}
//
// In a quoted text and a translation's key, [l] stands for the value of l.
//
// Most of a layout is the same on all pages of a language. So templates are not
// run for each page: they are worked out once for each language, down to what
// depends on the page. A page is then a few copies.
#pragma once
#include "base.h"

typedef enum { TEXT, PUT, IF, EACH, INCLUDE, LAYOUT, TITLE_IS } NodeType;
typedef struct Node {
  NodeType type;
  Str text;              // TEXT: itself; the others: what is in the braces
  Str name;              // EACH: the variable
  struct Node *then, *otherwise, *next;
} Node;

// What a page gives to its layout
typedef enum { CONSTANT, F_TITLE, F_BODY, F_KEY, F_PATH, F_SECTION, F_DATA, F_HERE, THING } Kind;
typedef struct {
  Kind kind;
  Str text;    // CONSTANT; F_DATA: which one
  int locale;  // F_HERE
  Str prefix;  // before the value
  void *thing; // THING: a menu item or a page, for its fields
} Value;

typedef struct { enum { O_TEXT, O_PUT, O_RAW, O_UNLESS, O_JUMP } type; Value a, b; int differs; size_t to; } Op;
typedef struct { Op *ops; size_t count, room; } Program;

typedef struct Var { Str name; Value value; struct Var *up; } Var;

// ---- Reading

typedef struct { Str rest; const char *file; } TemplateIn;

static Str word(Str *s) { // the next word; quotes hold one together
  *s = trim(*s);
  size_t n = 0;
  char quote = 0;
  for (; n < s->n && (quote || !blank(s->p[n])); n++) {
    if (quote ? s->p[n] == quote : s->p[n] == '\'' || s->p[n] == '"') quote = quote ? 0 : s->p[n];
  }
  Str w = {s->p, n};
  *s = trim(from(*s, n));
  return w;
}

static Node *read_nodes(TemplateIn *in, int inside, Str *end) {
  Node *first = NULL, **last = &first;
  for (;;) {
    const char *open = in->rest.n ? memmem(in->rest.p, in->rest.n, "{{", 2) : NULL;
    Str before = {in->rest.p, open ? (size_t)(open - in->rest.p) : in->rest.n};
    if (before.n) {
      Node *node = *last = alloc(sizeof(Node));
      node->text = before;
      last = &node->next;
    }
    if (!open) {
      if (inside) fail("%s: an {{ if }} or {{ each }} has no {{ end }}", in->file);
      return first;
    }
    const char *stop = in->rest.p + in->rest.n, *close = memmem(open, stop - open, "}}", 2);
    if (!close) fail("%s: {{ is not closed near \"%.30s\"", in->file, open);
    Str tag = trim((Str){open + 2, close - open - 2}), args = tag;
    close += 2;
    if (close < stop && *close == '\n') close++; // as Eta does
    in->rest = (Str){close, stop - close};
    Str verb = word(&args);
    if (same(verb, S("end")) || same(verb, S("else"))) {
      if (!inside) fail("%s: {{ %.*s }} ends nothing", in->file, ARG(verb));
      *end = verb;
      return first;
    }
    Node *node = *last = alloc(sizeof(Node));
    last = &node->next;
    node->text = args;
    Str reason = {0}, equals = args;
    if (same(verb, S("if"))) {
      node->type = IF;
      node->then = read_nodes(in, 1, &reason);
      if (same(reason, S("else"))) node->otherwise = read_nodes(in, 1, &reason);
    } else if (same(verb, S("each"))) {
      node->type = EACH;
      node->name = word(&node->text);
      if (!same(word(&node->text), S("in"))) fail("%s: {{ each x in … }} expected", in->file);
      node->then = read_nodes(in, 1, &reason);
      if (!same(reason, S("end"))) fail("%s: {{ each }} has no {{ else }}", in->file);
    } else if (same(verb, S("include"))) {
      node->type = INCLUDE;
    } else if (same(verb, S("layout"))) {
      node->type = LAYOUT;
    } else if (same(verb, S("title")) && same(word(&equals), S("="))) {
      node->type = TITLE_IS;
      node->text = equals;
    } else {
      node->type = PUT;
      node->text = tag;
    }
  }
}

static void add_op(Program *program, Op op) {
  if (program->count == program->room) {
    program->room = program->room * 2 + 32;
    program->ops = realloc(program->ops, program->room * sizeof(Op));
  }
  program->ops[program->count++] = op;
}

// Text next to text becomes one, unless a jump goes in between
static void add_text(Program *program, Str s, size_t *barrier) {
  if (!s.n) return;
  Op *last = program->count > *barrier ? &program->ops[program->count - 1] : NULL;
  if (last && last->type == O_TEXT) {
    Buf b = {0};
    add(&b, last->a.text);
    add(&b, s);
    last->a.text = as_str(b);
  } else {
    add_op(program, (Op){.type = O_TEXT, .a = {.text = s}});
  }
}
