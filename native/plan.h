// plan.h: layouts as the few pieces that do not change from page to page, with
// their text minified and their links rewritten once. Included by site.c.
//
// To minify a layout before its values are known is only right if they cannot
// change how the text around them is read. So the place of each value, `if` and
// `end` is marked, and what the HTML is there (text, inside a tag, a quoted
// attribute, <title>…) has to be the same on all ways to get there, and spaces
// may not meet. When that is not certain there is no plan, or a page does not
// follow it: it is then made the plain way, whole. CHECK_PLANS does both.

typedef struct {
  enum { P_TEXT, P_PUT, P_LINK, P_BODY, P_UNLESS, P_JUMP } type;
  Str text;
  Value a, b;
  int differs, is_href, in_text;
  size_t to;
} Step;
typedef struct Plan {
  Step *steps;
  size_t count;
  int locale;
  List links; // in the layout itself, to check: what it became, and as written
  int links_checked;
} Plan;

// ---- What the HTML is at its end

enum { UNKNOWN = -1, IN_TEXT = 0, IN_TAG, AFTER_EQUALS, IN_QUOTES, IN_APOSTROPHES, IN_VERBATIM };

static int place_at_end(Str html) { // reads tags as minify_html() does
  const char *p = html.p, *end = p + html.n;
  while (p < end) {
    const char *start = p = memchr(p, '<', end - p);
    if (!p) return IN_TEXT;
    if (++p == end) return UNKNOWN;
    int closes = *p == '/';
    if (p + closes == end) return UNKNOWN;
    if (letter(p[closes])) {
      const char *name = p + closes, *q = name + 1;
      while (q < end && *q != '>' && *q != '/' && !blank(*q)) q++;
      if (q == end) return UNKNOWN;
      int after_equals = 0;
      for (p = q; p < end && *p != '>'; p++) {
        if (after_equals && (*p == '"' || *p == '\'')) {
          char quote = *p;
          if (!(p = memchr(p + 1, quote, end - p - 1))) return quote == '"' ? IN_QUOTES : IN_APOSTROPHES;
          after_equals = 0;
        } else if (*p == '=') {
          after_equals = 1;
        } else if (!html_space(*p)) {
          after_equals = 0;
        }
      }
      if (p == end) return after_equals ? AFTER_EQUALS : IN_TAG;
      p++;
      if (closes) continue;
      size_t size = q - name;
      for (int v = 0; VERBATIM[v]; v++) {
        if (strlen(VERBATIM[v]) != size || strncasecmp(VERBATIM[v], name, size)) continue;
        for (;; p++) {
          const char *close = memmem(p, end - p, "</", 2);
          if (!close) return p < end && end[-1] == '<' ? UNKNOWN : IN_VERBATIM + v;
          p = close;
          if (p + size + 3 > end) return UNKNOWN;
          if (!strncasecmp(p + 2, VERBATIM[v], size) && (strchr("/>", p[size + 2]) || blank(p[size + 2]))) break;
        }
        break;
      }
      continue;
    }
    if (end - start >= 4 && !memcmp(start, "<!--", 4)) { // only the usual ones
      const char *close = memmem(start + 4, end - start - 4, "--", 2);
      if (!close || close == start + 4 || start[4] == '-' || start[4] == '>' || close + 2 >= end || close[2] != '>') return UNKNOWN;
      p = close + 3;
    } else if (*p == '!' || *p == '?' || *p == '/') {
      if (!(p = memchr(p, '>', end - p))) return UNKNOWN;
      p++;
    }
  }
  return IN_TEXT;
}

// ---- Making a plan

static int is_untouched(Str link) { // like the start of put_link(): known without more of the link
  size_t n = 0;
  if (link.n && letter(*link.p)) {
    while (n < link.n && (letter(link.p[n]) || (link.p[n] >= '0' && link.p[n] <= '9') || strchr("+.-", link.p[n]))) n++;
  }
  return (n && n < link.n && link.p[n] == ':') || (link.n && strchr("#?", *link.p)) || starts(link, S("//")) ||
         starts(link, S("/assets/"));
}
static int has_space(Str s) {
  for (size_t i = 0; i < s.n; i++) if (blank(s.p[i])) return 1;
  return 0;
}

// The next `href="` or `src="`: where the link starts, or NULL
static const char *next_link(Str s, int *is_href) {
  const char *href = s.n ? memmem(s.p, s.n, "href=\"", 6) : NULL;
  const char *src = s.n ? memmem(s.p, href ? (size_t)(href - s.p) : s.n, "src=\"", 5) : NULL;
  *is_href = !src;
  return src ? src + 5 : href ? href + 6 : NULL;
}

#define MARK 2 // a character that is not in templates; then the step, in 6 letters
#define MARK_SIZE 7
static void add_mark(Buf *b, size_t step) {
  char mark[MARK_SIZE] = {MARK};
  for (int i = 1; i < MARK_SIZE; i++, step /= 16) mark[i] = 'A' + step % 16;
  add(b, (Str){mark, MARK_SIZE});
}

static Plan *make_plan(Program *program, int l) {
  size_t count = program->count;
  Op *ops = program->ops;
  Step *steps = alloc((count + 1) * sizeof(Step));
  char *marked = alloc(count + 1), *spaced = alloc(count + 2);
  int *place = alloc((count + 1) * sizeof(int));
  for (size_t i = 0; i < count; i++) {
    marked[i] |= ops[i].type != O_TEXT;
    if (ops[i].type == O_UNLESS || ops[i].type == O_JUMP) marked[ops[i].to] = 1;
  }
  Buf whole = {0};
  int bodies = 0;
  for (size_t i = 0; i <= count; i++) {
    if (marked[i]) {
      place[i] = place_at_end(as_str(whole));
      if (place[i] == UNKNOWN) return NULL;
      add_mark(&whole, i);
    }
    if (i == count) break;
    Op *op = &ops[i];
    if (op->type == O_TEXT) {
      if (memchr(op->a.text.p, MARK, op->a.text.n)) return NULL;
      add(&whole, op->a.text);
    } else if (op->type == O_RAW) {
      // Only the page's text, and where HTML can be: it ends with a line
      if (op->a.kind != F_BODY || op->a.text.n || place[i] != IN_TEXT) return NULL;
      add_char(&whole, '\n');
      bodies++;
    } else if (op->type == O_PUT && op->a.kind == F_BODY) {
      return NULL;
    }
  }
  if (bodies > 1) return NULL;
  for (size_t i = 0; i < count; i++) {
    if (ops[i].type == O_UNLESS && (place[i] != place[ops[i].to] || (i + 1 < count && marked[i + 1] && place[i] != place[i + 1]))) return NULL;
    if (ops[i].type == O_JUMP && place[i] != place[ops[i].to]) return NULL;
  }
  char *small = alloc(whole.n + 1);
  Str left = {small, minify_html(as_str(whole), small)};

  // Back to steps. `spaced`: a way to get there ends with a space, or nothing
  // came before; then the text there may not start with one.
  spaced[0] = 1;
  for (size_t i = 0; i <= count; i++) {
    if (marked[i]) {
      char mark[MARK_SIZE];
      add_mark(&(Buf){mark, 0, MARK_SIZE * 4}, i);
      if (!starts(left, (Str){mark, MARK_SIZE})) return NULL;
      left = from(left, MARK_SIZE);
    }
    if (i == count) break;
    Op *op = &ops[i];
    Step *step = &steps[i];
    *step = (Step){.a = op->a, .b = op->b, .differs = op->differs, .to = op->to, .in_text = place[i] == IN_TEXT};
    switch (op->type) {
      case O_PUT:
        step->type = P_PUT;
        break;
      case O_RAW:
        step->type = P_BODY;
        break;
      case O_JUMP:
      case O_UNLESS:
        step->type = op->type == O_JUMP ? P_JUMP : P_UNLESS;
        spaced[op->to] |= spaced[i];
        if (op->type == O_UNLESS) spaced[i + 1] |= spaced[i];
        break;
      case O_TEXT: {
        const char *end = left.n ? memchr(left.p, MARK, left.n) : NULL;
        Str piece = {left.p, end ? (size_t)(end - left.p) : left.n};
        left = from(left, piece.n);
        step->type = P_TEXT;
        step->text = piece;
        int before = i && marked[i] ? place[i] : IN_TEXT;
        if (piece.n ? spaced[i] && *piece.p == ' ' && before == IN_TEXT : 0) return NULL;
        spaced[i + 1] |= piece.n ? piece.p[piece.n - 1] == ' ' : spaced[i];
        break;
      }
    }
  }
  if (left.n || spaced[count]) return NULL;

  // Links
  Plan *plan = alloc(sizeof(Plan));
  *plan = (Plan){steps, count, l, {0}, 0};
  for (size_t i = 0; rewrite_links && i < count; i++) {
    if (steps[i].type != P_TEXT) continue;
    Str rest = steps[i].text;
    Buf out = {0};
    int is_href;
    for (const char *at; (at = next_link(rest, &is_href));) {
      add(&out, (Str){rest.p, at - rest.p});
      rest = from(rest, at - rest.p);
      const char *close = memchr(rest.p, '"', rest.n);
      Str link = {rest.p, close ? (size_t)(close - rest.p) : rest.n};
      if (has_space(link)) return NULL;
      if (close) {
        // A relative one depends on the page
        if (link.n && *link.p != '/' && !is_untouched(link)) return NULL;
        size_t start = out.n;
        put_link(&out, link, &pages[0], l, is_href);
        push(&plan->links, text("%.*s", (int)(out.n - start), out.p + start));
        push(&plan->links, link);
      } else if (!is_untouched(link)) {
        // The whole link is a value
        if (link.n || i + 2 >= count || steps[i + 1].type != P_PUT || steps[i + 2].type != P_TEXT || marked[i + 2] ||
            !starts(steps[i + 2].text, S("\""))) {
          return NULL;
        }
        steps[i + 1].type = P_LINK;
        steps[i + 1].is_href = is_href;
      } else {
        add(&out, link);
      }
      rest = from(rest, link.n);
    }
    add(&out, rest);
    steps[i].text = as_str(out);
  }
  return plan;
}

// ---- A page's text

static Str plain_html(Worker *w, Str source) {
  Text *text = &w->text;
  if (!text->has_plain) {
    text->plain.n = 0;
    reserve(&text->plain, MD_ROOM(source.n));
    text->plain.n = md_complete(w->markdown, source.p, source.n, text->plain.p);
    text->has_plain = 1;
  }
  return as_str(text->plain);
}

static void add_body_link(Text *text, size_t at, size_t size, int is_href) {
  if (text->count == text->room) text->links = realloc(text->links, (text->room = text->room * 2 + 16) * sizeof(struct Link));
  text->links[text->count++] = (struct Link){at, size, is_href};
}

static void convert(Worker *w, Str source) {
  Text *text = &w->text;
  text->html.n = text->count = text->has_plain = text->is_ready = 0;
  reserve(&text->html, MD_ROOM(source.n));
  size_t n = md_fast(w->markdown, source.p, source.n, text->html.p), count;
  if (n != (size_t)-1) {
    text->html.n = n;
    text->is_ready = n > 0;
    const MdLink *links = md_links(w->markdown, &count);
    for (size_t i = 0; i < count; i++) add_body_link(text, links[i].at, links[i].size, 1);
    return;
  }
  Str plain = plain_html(w, source);
  if (place_at_end(plain) != IN_TEXT || !ends(plain, S("\n"))) return;
  reserve(&text->html, plain.n + 1);
  text->html.n = minify_html(plain, text->html.p);
  Str rest = as_str(text->html);
  if (!rest.n) return;
  int is_href;
  for (const char *at; (at = next_link(rest, &is_href));) {
    rest = from(rest, at - rest.p);
    const char *close = memchr(rest.p, '"', rest.n);
    if (!close || has_space((Str){at, close - at})) return;
    add_body_link(text, at - text->html.p, close - at, is_href);
    rest = from(rest, close - at);
  }
  text->is_ready = 1;
}

// ---- Following a plan

static Str value_of(Value *v, Now *now) { // without the prefix
  switch (v->kind) {
    case F_TITLE: return now->title;
    case F_KEY: return now->page->key;
    case F_PATH: return now->page->path[now->l];
    case F_HERE: return now->page->path[v->locale];
    case F_DATA: return field(now->fields, v->text);
    case F_SECTION: {
      Str s = now->page->key;
      const char *slash = memchr(s.p, '/', s.n);
      if (slash) s.n = slash - s.p;
      return s;
    }
    default: return v->text;
  }
}

// Whether spaces around it stay as they are, and it has none to minify
static int is_plain(Str s) {
  if (!s.n || blank(*s.p) || blank(s.p[s.n - 1])) return 0;
  for (size_t i = 1; i < s.n; i++) if (blank(s.p[i]) && (s.p[i] != ' ' || s.p[i - 1] == ' ')) return 0;
  return 1;
}

// Writes the page to w->small. 0: it has to be made the plain way.
static int follow(Plan *plan, Worker *w, Now *now) {
  Text *text = &w->text;
  Buf *out = &w->small, *scratch = &w->html;
  if (!text->is_ready) return 0;
  size_t links = w->links.count;
  out->n = 0;
  for (size_t i = 0; i < plan->count; i++) {
    Step *step = &plan->steps[i];
    switch (step->type) {
      case P_TEXT:
        add(out, step->text);
        break;
      case P_BODY: {
        size_t at = 0;
        for (size_t k = 0; rewrite_links && k < text->count; k++) {
          struct Link *link = &text->links[k];
          add(out, (Str){text->html.p + at, link->at - at});
          put_url(w, out, (Str){text->html.p + link->at, link->size}, now->page, now->l, link->is_href);
          at = link->at + link->size;
        }
        add(out, from(as_str(text->html), at));
        break;
      }
      case P_PUT: {
        size_t start = out->n;
        put(out, &step->a, now, 0);
        if (step->in_text && !is_plain((Str){out->p + start, out->n - start})) goto no;
        break;
      }
      case P_LINK:
        scratch->n = 0;
        put(scratch, &step->a, now, 0);
        if (has_space(as_str(*scratch))) goto no;
        put_url(w, out, as_str(*scratch), now->page, now->l, step->is_href);
        break;
      case P_JUMP:
        i = step->to - 1;
        break;
      case P_UNLESS: {
        if (step->a.prefix.n || step->b.prefix.n) goto no;
        Str a = value_of(&step->a, now), b = value_of(&step->b, now);
        if (!(step->differs == 2 ? is_true(a) : same(a, b) != step->differs)) i = step->to - 1;
        break;
      }
    }
  }
  if (!__atomic_exchange_n(&plan->links_checked, 1, __ATOMIC_RELAXED)) {
    for (size_t i = 0; i < plan->links.count; i += 2) check_link(w, plan->links.items[i], plan->links.items[i + 1], now->page, now->l);
  }
  return 1;
no:
  w->links.count = links;
  return 0;
}
