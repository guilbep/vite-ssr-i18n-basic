// markdown.c: Markdown to HTML, the same as the plugin makes.
//
// Two converters. The fast one knows the plain use of the usual syntax, and
// gives up on anything that it is not sure of. md4c then does the page: it knows
// all of CommonMark, and takes about ten times longer. fuzz.c compares them.
#define _GNU_SOURCE
#include "markdown.h"
#include "letters.h"
#include "vendor/md4c/md4c-html.h"
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>

#ifdef MD_WHY
#define NO (fprintf(stderr, "%s:%d\n", __FILE__, __LINE__), (size_t)-1)
#else
#define NO ((size_t)-1)
#endif

#ifdef MD_WHY
#define UNSURE (fprintf(stderr, "%s:%d %.40s\n", __FILE__, __LINE__, p), NULL)
#else
#define UNSURE NULL
#endif

typedef struct { char *text; size_t size; int last; } Id;
struct Markdown {
  uint64_t *bits; size_t bits_room;
  Id *ids; size_t ids_count, ids_room; // open addressing; a power of two
  char *names; size_t names_size, names_room;
  char *raw; size_t raw_size, raw_room;
  char *out;
  MdLink *links; size_t links_count, links_room;
};

const MdLink *md_links(const Markdown *m, size_t *count) {
  *count = m->links_count;
  return m->links;
}

// ---- What there is in assembly, and this processor can run

int md_level = NOTHING;
#if defined(__x86_64__) && !defined(NO_ASSEMBLY)
void md_index_avx2(const char *, size_t, uint64_t *);
void md_index_avx512(const char *, size_t, uint64_t *);
size_t md_slug_avx512(const char *, size_t, char *);

static int best_level(void) {
  __builtin_cpu_init();
  if (!__builtin_cpu_supports("avx2")) return NOTHING;
  if (!__builtin_cpu_supports("avx512bw")) return AVX2;
  return __builtin_cpu_supports("avx512vbmi2") && __builtin_cpu_supports("bmi2") ? AVX512_2 : AVX512;
}
#elif defined(__aarch64__) && !defined(NO_ASSEMBLY)
void md_index_neon(const char *, size_t, uint64_t *);
static int best_level(void) { return NEON; }
#else
static int best_level(void) { return NOTHING; }
#endif

void md_start(void) {
  md_level = getenv("NO_ASSEMBLY") ? NOTHING : best_level();
}

Markdown *md_new(void) {
  return calloc(1, sizeof(Markdown));
}

static void *grow(void *p, size_t *room, size_t need, size_t unit) {
  if (need <= *room) return p;
  *room = need * 2;
  p = realloc(p, *room * unit);
  if (!p) abort();
  return p;
}

// ---- Heading ids, as slugify() and headingId() in markdown.js

static size_t utf8(const char *p, const char *end, uint32_t *code) {
  const unsigned char *s = (const unsigned char *)p;
  size_t left = end - p;
  if (s[0] < 0x80) return *code = s[0], 1;
  if (s[0] >= 0xC2 && s[0] < 0xE0 && left > 1) return *code = (s[0] & 31) << 6 | (s[1] & 63), 2;
  if (s[0] >= 0xE0 && s[0] < 0xF0 && left > 2) return *code = (s[0] & 15) << 12 | (s[1] & 63) << 6 | (s[2] & 63), 3;
  if (s[0] >= 0xF0 && left > 3) return *code = (s[0] & 7) << 18 | (s[1] & 63) << 12 | (s[2] & 63) << 6 | (s[3] & 63), 4;
  return *code = 0xFFFD, 1;
}

static size_t put_utf8(char *o, uint32_t c) {
  if (c < 0x80) return o[0] = c, 1;
  if (c < 0x800) return o[0] = 0xC0 | c >> 6, o[1] = 0x80 | (c & 63), 2;
  if (c < 0x10000) return o[0] = 0xE0 | c >> 12, o[1] = 0x80 | (c >> 6 & 63), o[2] = 0x80 | (c & 63), 3;
  return o[0] = 0xF0 | c >> 18, o[1] = 0x80 | (c >> 12 & 63), o[2] = 0x80 | (c >> 6 & 63), o[3] = 0x80 | (c & 63), 4;
}

static int is_alnum(unsigned char c) {
  return (unsigned)((c | 32) - 'a') < 26 || (unsigned)(c - '0') < 10;
}

// The last pair that starts at or before this character
static const unsigned *pair_at(const unsigned (*pairs)[2], size_t count, unsigned code) {
  size_t low = 0;
  while (count > 1) {
    size_t half = count / 2;
    if (pairs[low + half][0] <= code) low += half;
    count -= half;
  }
  return pairs[low];
}
#define PAIR(table, code) pair_at(table, sizeof(table) / sizeof(*table), code)

static size_t slug(const char *p, const char *end, char *o) {
  char *start = o;
  size_t spaces = 0; // written once something follows them
  int begun = 0;
  while (p < end) {
    unsigned char c = *p;
    if (c == '<') {
      const char *close = memchr(p, '>', end - p);
      if (close > p + 1) { p = close + 1; continue; }
    }
    if (c == '&') {
      const char *q = p + 1;
      while (q < end && (is_alnum(*q) || *q == '#')) q++;
      if (q > p + 1 && q < end && *q == ';') { p = q + 1; continue; }
    }
    if (c == ' ') {
      spaces += begun;
      p++;
      continue;
    }
    begun = 1;
    for (; spaces; spaces--) *o++ = '-';
    if (c < 0x80) {
      if (c >= 'A' && c <= 'Z') *o++ = c + 32;
      else if (is_alnum(c) || c == '_' || c == '-') *o++ = c;
      p++;
      continue;
    }
    uint32_t code;
    p += utf8(p, end, &code);
    const unsigned *lower = PAIR(LOWER, code), *letters;
    if (lower[0] == code) code = lower[1];
    letters = PAIR(LETTERS, code);
    if (code < 0x80 || (code >= letters[0] && code <= letters[1])) o += put_utf8(o, code);
  }
  return o - start;
}

static Id *find_id(Markdown *m, const char *text, size_t size) {
  uint64_t h = size, part;
  for (size_t i = 0; i < size; i += 8) {
    part = 0;
    memcpy(&part, text + i, size - i < 8 ? size - i : 8);
    h = (h ^ part) * 0x9E3779B97F4A7C15u;
    h ^= h >> 32;
  }
  for (size_t i = h & (m->ids_room - 1);; i = (i + 1) & (m->ids_room - 1)) {
    Id *id = &m->ids[i];
    if (!id->text || (id->size == size && !memcmp(id->text, text, size))) return id;
  }
}

static void clear_ids(Markdown *m, size_t text_size) {
  // No more headings than a third of the bytes: "#\n" and a letter
  size_t need = 64;
  while (need < text_size / 8) need *= 2;
  if (need > m->ids_room) {
    free(m->ids);
    m->ids = calloc(m->ids_room = need, sizeof(Id));
  } else if (m->ids_count) {
    memset(m->ids, 0, m->ids_room * sizeof(Id));
  }
  m->ids_count = m->names_size = 0;
  if (m->names_room < text_size * 8 + 4096) {
    free(m->names);
    m->names = malloc(m->names_room = text_size * 8 + 4096);
  }
}

static void add_id(Markdown *m, Id *at, const char *text, size_t size, int last) {
  char *copy = m->names + m->names_size;
  memcpy(copy, text, size);
  m->names_size += size;
  *at = (Id){copy, size, last};
  if (++m->ids_count * 2 < m->ids_room) return;
  Id *old = m->ids;
  size_t room = m->ids_room;
  m->ids = calloc(m->ids_room = room * 2, sizeof(Id));
  for (size_t i = 0; i < room; i++) {
    if (old[i].text) *find_id(m, old[i].text, old[i].size) = old[i];
  }
  free(old);
}

// Writes the id of a heading with this content; the table must have room
static char *put_id(Markdown *m, const char *html, const char *end, char *o) {
  size_t size = (size_t)-1;
#if defined(__x86_64__) && !defined(NO_ASSEMBLY)
  if (md_level == AVX512_2 && end - html <= 64) size = md_slug_avx512(html, end - html, o);
#endif
  if (size == (size_t)-1) size = slug(html, end, o);
  if (!size) memcpy(o, "section", size = 7);
  Id *base = find_id(m, o, size);
  if (!base->text) {
    add_id(m, base, o, size, 0);
    return o + size;
  }
  int n = base->last;
  size_t full;
  do full = size + sprintf(o + size, "-%d", ++n);
  while (find_id(m, o, full)->text);
  base->last = n;
  add_id(m, find_id(m, o, full), o, full, 0);
  return o + full;
}

// ---- Links: `other.md#x` becomes `other.html#x`

static char *put_link(const char *p, const char *end, char *o) {
  size_t size = end - p;
  const char *q = p;
  while (q < end && (unsigned)((*q | 32) - 'a') < 26) q++;
  int external = size && (*p == '#' || (size > 1 && p[0] == '/' && p[1] == '/') || (q > p && q < end && *q == ':'));
  if (!external) {
    for (q = p; q + 3 <= end; q++) {
      if (memcmp(q, ".md", 3) || (q + 3 < end && q[3] != '#' && q[3] != '?')) continue;
      memcpy(o, p, q - p);
      o += q - p;
      memcpy(o, ".html", 5);
      o += 5;
      p = q + 3;
      break;
    }
  }
  memcpy(o, p, end - p);
  return o + (end - p);
}

// ---- The fast converter
//
// It writes HTML that is minified, and keeps where the links are.


// Special: what the converter has to look at. Also a space after a space, and
// the point of `www.`
static const unsigned char SPECIAL[256] = {
  [0] = 1, ['\t'] = 1, ['\n'] = 1, ['\r'] = 1, ['!'] = 1, ['"'] = 1, ['&'] = 1, ['*'] = 1,
  [':'] = 1, ['<'] = 1, ['>'] = 1, ['@'] = 1, ['['] = 1, ['\\'] = 1, [']'] = 1, ['_'] = 1,
  ['`'] = 1, ['|'] = 1, ['~'] = 1,
};

static void find_special(const char *p, size_t size, uint64_t *bits) {
#if defined(__x86_64__) && !defined(NO_ASSEMBLY)
  if (md_level >= AVX512) return md_index_avx512(p, size, bits);
  if (md_level == AVX2) return md_index_avx2(p, size, bits);
#elif defined(__aarch64__) && !defined(NO_ASSEMBLY)
  if (md_level == NEON) return md_index_neon(p, size, bits);
#endif
  uint64_t before = 0, w1 = 0, w2 = 0;
  for (size_t i = 0; i < size; i += 64) {
    uint64_t x = 0, spaces = 0, ws = 0, points = 0;
    for (int j = 0; j < 64; j++) {
      x |= (uint64_t)SPECIAL[(unsigned char)p[i + j]] << j;
      spaces |= (uint64_t)(p[i + j] == ' ') << j;
      ws |= (uint64_t)(p[i + j] == 'w') << j;
      points |= (uint64_t)(p[i + j] == '.') << j;
    }
    bits[i / 64] = x | (spaces & (spaces << 1 | before)) | (points & (ws << 1 | w1) & (ws << 2 | w2));
    before = spaces >> 63;
    w1 = ws >> 63;
    w2 = ws >> 62;
  }
}

typedef struct { const char *text; const uint64_t *bits; } In;

// Copies up to the next special byte; returns how many
static inline __attribute__((always_inline)) size_t copy(const In *in, const char *p, char *o) {
  size_t at = p - in->text, word = at / 64, n;
  uint64_t x = in->bits[word] >> (at & 63);
  if (__builtin_expect(x != 0, 1)) {
    n = __builtin_ctzll(x);
  } else {
    n = 64 - (at & 63);
    while (!(x = in->bits[++word])) n += 64;
    n += __builtin_ctzll(x);
  }
  size_t i = 0;
  do memcpy(o + i, p + i, 32); while ((i += 32) < n);
  return n;
}

#define PUT(s) (memcpy(o, s, sizeof(s) - 1), o += sizeof(s) - 1)

static inline char *put_escaped(char *o, char c) {
  switch (c) {
    case '&': PUT("&amp;"); break;
    case '<': PUT("&lt;"); break;
    case '>': PUT("&gt;"); break;
    case '"': PUT("&quot;"); break;
    default: *o++ = c;
  }
  return o;
}

static int is_letter_before(const char *p) { // the character that ends before p
  return is_alnum(p[-1]) || ((p[-1] & 0xC0) == 0x80 && (unsigned char)p[-2] == 0xC3);
}
static int is_letter_after(const char *p) {
  return is_alnum(p[0]) || (unsigned char)p[0] == 0xC3;
}
static const unsigned char LINK[256] = {
  ['0' ... '9'] = 1, ['A' ... 'Z'] = 1, ['a' ... 'z'] = 1, ['/'] = 1, [':'] = 1, ['.'] = 1, ['-'] = 1, ['_'] = 1,
  ['?'] = 1, ['='] = 1, ['#'] = 1, ['%'] = 1, ['+'] = 1, [','] = 1, [';'] = 1,
};
static int is_link_char(unsigned char c) { return LINK[c]; }

typedef enum { IN_LINE, IN_CELL, IN_HEADING } Place;

// Text up to the end of a line, a cell (at `|`) or a link's text (at `stop`).
// Emphasis has to end where it began. NULL: not sure.
static const char *inline_text(Markdown *m, const In *in, const char *p, const char *stop, Place place, char **out) {
  char *o = *out;
  const char *start = p;
  char open[2]; // the character for <em>, the next one for <strong>
  int depth = 0;
  for (;;) {
    size_t n = copy(in, p, o);
    p += n;
    o += n;
    char c = *p;
    switch (c) {
      case '\n':
        goto end;
      case '|':
        if (place != IN_CELL) { *o++ = c; p++; break; }
        goto end;
      case ' ': // after another one
        if (place == IN_HEADING) return UNSURE; // the id counts them
        p++;
        break;
      case '.': // after `ww`: an address is a link too
        if (p - start >= 3 && p[-3] == 'w' && (p - start == 3 || p[-4] != '/')) return UNSURE;
        *o++ = c;
        p++;
        break;
      case ']':
        if (p == stop) goto end;
        *o++ = c;
        p++;
        break;
      case '~': { // about: `~80 %`. No strikethrough can end here.
        char before = p > start ? p[-1] : ' ';
        if (before != ' ' && before != '(' && before != '*') return UNSURE;
        if (!is_alnum(p[1])) return UNSURE;
        *o++ = c;
        p++;
        break;
      }
      case '<': // no tag: `a < b`, `<0.3%`
        if (p[1] != ' ') {
          const char *q = p + 1;
          while ((unsigned)(*q - '0') < 10 || *q == '.') q++;
          if (q == p + 1 || (*q != ' ' && *q != '%' && *q != ')' && *q != '\n')) return UNSURE;
        }
        o = put_escaped(o, c);
        p++;
        break;
      case '@': // no address
        if (p > start && !strchr(" ([\"", p[-1])) return UNSURE;
        *o++ = c;
        p++;
        break;
      case '"':
      case '>':
        o = put_escaped(o, c);
        p++;
        break;
      case ':':
        if (p[1] == '/' && p[2] == '/') return UNSURE; // an address on its own
        *o++ = c;
        p++;
        break;
      case '!':
        if (p[1] == '[') return UNSURE;
        *o++ = c;
        p++;
        break;
      case '_':
        if (p > start && is_alnum(p[-1]) && is_alnum(p[1])) { // snake_case
          *o++ = c;
          p++;
          break;
        }
        goto emphasis;
      case '&':
        if (p[1] != ' ') return UNSURE;
        o = put_escaped(o, c);
        p++;
        break;
      case '`': {
        const char *q = p + 1;
        if (*q == '`' || *q == ' ') return UNSURE;
        while (*q != '`' && *q != '\n') q++;
        if (*q != '`' || q[1] == '`') return UNSURE;
        if (stop && q > stop) return UNSURE;
        PUT("<code>");
        for (p++; p < q; p++) {
          if (*p == '\t' || *p == '\r' || !*p || (place == IN_CELL && (*p == '|' || *p == '\\'))) return UNSURE;
          if (*p == ' ' && p[-1] == ' ') {
            if (place == IN_HEADING) return UNSURE;
            continue;
          }
          o = put_escaped(o, *p);
        }
        PUT("</code>");
        p++;
        break;
      }
      emphasis:
      case '*': {
        int strong = p[1] == c;
        char kind = strong ? c + 1 : c;
        const char *next = p + 1 + strong;
        if (*next == '*' || *next == '_' || (p > start && (p[-1] == '*' || p[-1] == '_'))) return UNSURE;
        int after_text = p > start && (is_letter_before(p) || strchr("`.,;:!?)%\"", p[-1]));
        int before_text = is_letter_after(next) || *next == '`' || *next == '(' || *next == '"';
        if (depth && open[depth - 1] == kind) {
          if (!after_text || before_text) return UNSURE;
          // Of the others, only general punctuation such as a dash
          if ((unsigned char)*next >= 0x80 && memcmp(next, "\xE2\x80", 2)) return UNSURE;
          if (!memcmp(next, "\xE2\x80", 2) && (unsigned char)next[2] < 0x90) return UNSURE;
          depth--;
          if (strong) PUT("</strong>");
          else PUT("</em>");
        } else {
          if (!before_text || (p > start && p[-1] != ' ' && p[-1] != '(')) return UNSURE;
          if (depth == 2 || (depth && open[0] == kind)) return UNSURE;
          open[depth++] = kind;
          if (strong) PUT("<strong>");
          else PUT("<em>");
        }
        p = next;
        break;
      }
      case '[': {
        if (stop) return UNSURE;
        const char *close = p + 1;
        while (*close != ']' && *close != '[' && *close != '\n') close++;
        if (*close != ']' || close == p + 1 || close[1] != '(') return UNSURE;
        const char *url = close + 2, *q = url;
        while (is_link_char(*q)) q++;
        if (*q != ')' || q == url) return UNSURE;
        PUT("<a href=\"");
        char *at = o;
        o = put_link(url, q, o);
        m->links = grow(m->links, &m->links_room, m->links_count + 1, sizeof(MdLink));
        m->links[m->links_count++] = (MdLink){at - m->out, o - at};
        PUT("\">");
        if (inline_text(m, in, p + 1, close, place, &o) != close) return UNSURE;
        PUT("</a>");
        p = q + 1;
        break;
      }
      default: // \ and control characters
        return UNSURE;
    }
  }
end:
  if (depth) return UNSURE;
  *out = o;
  return p;
}

// Whether text can start here, and not some other block
static int is_text_start(const char *p) {
  unsigned char c = *p;
  if (is_alnum(c)) {
    if (c > '9') return 1;
    do p++; while ((unsigned)(*p - '0') < 10);
    return *p != '.' && *p != ')';
  }
  if (c >= 0x80) return 1;
  if (c == '*' || c == '_') return p[1] != ' ' && p[1] != '\n' && p[1] != '\t';
  if (c == '`') return p[1] != '`';
  return c == '[' || c == '(' || c == '"' || c == '\'' || c == '.' || c == ',' || c == '/' || c == '$' || c == '%';
}

// Size of `- `, `* ` or `12. ` here, or 0
static int list_marker(const char *p) {
  if ((*p == '-' || *p == '*') && p[1] == ' ') return 2;
  int n = 0;
  while ((unsigned)(p[n] - '0') < 10) n++;
  return n && p[n] == '.' && p[n + 1] == ' ' ? n + 2 : 0;
}

// A list whose markers are `indent` spaces from the start of the line, and the
// lists in it. NULL: not sure.
static const char *list(Markdown *m, const In *in, const char *p, const char *end, int indent, char **out) {
  char *o = *out, c = p[indent];
  int marker = list_marker(p + indent), ordered = is_alnum(c);
  if (indent > 12) return UNSURE;
  if (!ordered) {
    PUT("<ul> ");
  } else if (c == '1' && marker == 3) {
    PUT("<ol> ");
  } else {
    if (c == '0' || marker > 8 || indent) return UNSURE;
    PUT("<ol start=\"");
    memcpy(o, p, marker - 2);
    o += marker - 2;
    PUT("\"> ");
  }
  while (p < end) {
    int spaces = 0;
    while (p[spaces] == ' ') spaces++;
    if (spaces < indent) break; // of the list around this one, if any
    if (spaces > indent || !(marker = list_marker(p + indent))) {
      if (spaces == 0 && *p == '\n') break;
      return UNSURE;
    }
    p += indent;
    if (ordered ? !is_alnum(*p) : *p != c) return UNSURE; // another list
    p += marker;
    if (!is_text_start(p)) return UNSURE;
    PUT("<li>");
    if (!(p = inline_text(m, in, p, NULL, IN_LINE, &o)) || p[-1] == ' ') return UNSURE;
    p++;
    spaces = 0;
    while (p + spaces < end && p[spaces] == ' ') spaces++;
    if (spaces == indent + marker && list_marker(p + spaces)) {
      if (!(p = list(m, in, p, end, spaces, &o))) return UNSURE;
    }
    PUT("</li> ");
  }
  if (ordered) PUT("</ol> ");
  else PUT("</ul> ");
  *out = o;
  return p;
}

size_t md_fast(Markdown *m, const char *text, size_t size, char *out) {
  const char *p = text, *end = text + size;
  char *o = out;
  m->bits = grow(m->bits, &m->bits_room, size / 64 + 16, sizeof(uint64_t));
  find_special(text, size + 1, m->bits);
  clear_ids(m, size);
  m->out = out;
  m->links_count = 0;
  In in = {text, m->bits};

  while (p < end) {
    char c = *p;
    if (c == '\n') {
      p++;
    } else if (c == '#') {
      int level = 1;
      while (p[level] == '#') level++;
      p += level;
      if (level > 6 || p[0] != ' ' || p[1] == ' ' || p[1] == '\n' || p[1] == '#') return NO;
      p++;
      PUT("<h");
      *o++ = '0' + level;
      PUT(" id=\"");
      // The id comes first and is made of the content: write that further on
      size_t link = m->links_count;
      char *content = o + 2 * (memchr(p, '\n', end - p) - (void *)p) + 64, *tail = content;
      if (!(p = inline_text(m, &in, p, NULL, IN_HEADING, &tail))) return NO;
      if (p[-1] == ' ' || p[-1] == '#') return NO;
      o = put_id(m, content, tail, o);
      PUT("\">");
      if (o > content) return NO;
      memmove(o, content, tail - content);
      for (; link < m->links_count; link++) m->links[link].at -= content - o;
      o += tail - content;
      PUT("</h");
      *o++ = '0' + level;
      PUT("> ");
    } else if (list_marker(p)) {
      if (!(p = list(m, &in, p, end, 0, &o))) return NO;
      if (p < end && *p != '\n') return NO;
      while (p < end && *p == '\n') p++;
      // The list may go on, with other spacing
      if (p < end && (*p == ' ' || list_marker(p))) return NO;
    } else if (c == '>') {
      PUT("<blockquote> <p>");
      for (;;) {
        if (p[1] != ' ' || !is_text_start(p + 2)) return NO;
        if (!(p = inline_text(m, &in, p + 2, NULL, IN_LINE, &o)) || p[-1] == ' ') return NO;
        p++;
        if (p >= end || *p != '>') break;
        *o++ = ' ';
      }
      if (p < end && *p != '\n') return NO;
      PUT("</p> </blockquote> ");
    } else if (c == '`' && p[1] == '`') {
      if (p[2] != '`' || p[3] == '`') return NO;
      p += 3;
      PUT("<pre><code");
      if (*p != '\n') {
        PUT(" class=\"language-");
        while (is_alnum(*p) || *p == '-' || *p == '+' || *p == '#') *o++ = *p++;
        if (*p != '\n') return NO;
        PUT("\"");
      }
      *o++ = '>';
      for (p++;; ) {
        if (p >= end) return NO;
        const char *q = p;
        while (*q == ' ') q++;
        if (!memcmp(q, "```", 3)) {
          if (q > p) return NO; // a fence may be indented
          break;
        }
        for (;;) {
          size_t n = copy(&in, p, o);
          p += n;
          o += n;
          char d = *p++;
          if (!d || d == '\r' || d == '\t') return NO;
          o = put_escaped(o, d);
          if (d == '\n') break;
        }
      }
      if (p[3] != '\n') return NO;
      p += 4;
      PUT("</code></pre> ");
    } else if (c == '|') {
      int columns = 0;
      PUT("<table> <thead> ");
      for (int row = 0; p < end && *p == '|'; row++) {
        int cells = 0;
        p++;
        if (row == 1) {
          while (*p != '\n') {
            while (*p == ' ') p++;
            if (*p != '-') return NO;
            while (*p == '-') p++;
            while (*p == ' ') p++;
            if (*p++ != '|') return NO;
            cells++;
          }
          p++;
          if (cells != columns) return NO;
          if (*p != '|') return NO;
          PUT("<tbody> ");
          continue;
        }
        PUT("<tr> ");
        while (*p != '\n') {
          while (*p == ' ') p++;
          if (row) PUT("<td>");
          else PUT("<th>");
          if (*p != '|' && (!(p = inline_text(m, &in, p, NULL, IN_CELL, &o)) || *p != '|')) return NO;
          while (o[-1] == ' ') o--;
          if (row) PUT("</td> ");
          else PUT("</th> ");
          p++;
          cells++;
        }
        p++;
        PUT("</tr> ");
        if (row == 0) {
          PUT("</thead> ");
          columns = cells;
          if (*p != '|') return NO;
        } else if (cells != columns) {
          return NO;
        }
      }
      PUT("</tbody> </table> ");
      if (p < end && *p != '\n') return NO;
    } else {
      PUT("<p>");
      for (;;) {
        if (!is_text_start(p)) return NO;
        if (!(p = inline_text(m, &in, p, NULL, IN_LINE, &o)) || p[-1] == ' ') return NO;
        p++;
        if (p >= end || *p == '\n') break;
        *o++ = ' ';
      }
      PUT("</p> ");
    }
  }
  return o > out ? o - out - 1 : 0;
}

// ---- The complete one: md4c, then what md4w.js does after it

static void collect(const MD_CHAR *text, MD_SIZE size, void *data) {
  Markdown *m = data;
  m->raw = grow(m->raw, &m->raw_room, m->raw_size + size + 16, 1); // and zeros to look ahead in
  memcpy(m->raw + m->raw_size, text, size);
  m->raw_size += size;
}

static int is_space(char c) {
  return c == ' ' || (c >= 9 && c <= 13);
}

// `~3 W → ~$5`: no strikethrough next to a space
static void fix_strikethrough(Markdown *m, const char *text, size_t size) {
  if (!strstr(m->raw, "<del>") || memmem(text, size, "<del", 4)) return;
  char *o = m->raw;
  const char *p = m->raw, *open;
  while ((open = strstr(p, "<del>"))) {
    const char *inner = open + 5, *close = strstr(inner, "</del>");
    if (!close) break;
    memmove(o, p, open - p);
    o += open - p;
    int kept = close > inner && !is_space(*inner) && !is_space(close[-1]);
    char mark[2 + 80] = "~~";
    size_t n = 0, letters = 0;
    while (inner + n < close && inner[n] != '<' && inner[n] != '&') {
      if ((inner[n] & 0xC0) != 0x80 && ++letters > 20) break;
      n++;
    }
    memcpy(mark + 2, inner, n);
    int marks = memmem(text, size, mark, n + 2) ? 2 : 1;
    const char *before = kept ? "<del>" : &"~~"[2 - marks], *after = kept ? "</del>" : &"~~"[2 - marks];
    memcpy(o, before, strlen(before));
    o += strlen(before);
    memmove(o, inner, close - inner);
    o += close - inner;
    memcpy(o, after, strlen(after));
    o += strlen(after);
    p = close + 6;
  }
  size_t rest = m->raw + m->raw_size - p;
  memmove(o, p, rest + 1);
  m->raw_size = o + rest - m->raw;
}

size_t md_complete(Markdown *m, const char *text, size_t size, char *out) {
  m->raw_size = 0;
  if (md_html(text, size, collect, m,
              MD_FLAG_TABLES | MD_FLAG_STRIKETHROUGH | MD_FLAG_TASKLISTS | MD_FLAG_PERMISSIVEAUTOLINKS, 0)) {
    abort();
  }
  collect("", 0, m);
  memset(m->raw + m->raw_size, 0, 16);
  fix_strikethrough(m, text, size);
  clear_ids(m, size);
  const char *p = m->raw, *end = p + m->raw_size;
  char *o = out;
  int in_link = 0, link_is_auto = 0, in_cell = 0;
  while (p < end) {
    const char *q = p;
    while (q < end && *q != '<' && !(in_cell && *q == '\\')) q++;
    memcpy(o, p, q - p);
    o += q - p;
    p = q;
    if (p == end) break;
    if (*p == '\\') {
      if (p[1] == '|') p++; // still escaped in the code of a table
      *o++ = *p++;
    } else if (p[1] == 'h' && p[3] == 1) {
      char close[] = {'<', '/', 'h', p[2], '>', 0};
      const char *content = p + 5, *stop = strstr(content, close);
      memcpy(o, p, 3);
      o += 3;
      PUT(" id=\"");
      o = put_id(m, content, stop, o);
      PUT("\">");
      p = content;
    } else if (!memcmp(p, "<a href=\"", 9)) {
      const char *url = p + 9, *close = strchr(url, '"');
      if (in_link && (close = strchr(url, '>'))) { // an address in the text of a link
        link_is_auto = 1;
        p = close + 1;
        continue;
      }
      PUT("<a href=\"");
      o = put_link(url, close, o);
      p = close;
      in_link = 1;
    } else if (!memcmp(p, "</a>", 4)) {
      p += 4;
      if (link_is_auto) { link_is_auto = 0; continue; }
      PUT("</a>");
      in_link = 0;
    } else {
      if (!memcmp(p, "<td", 3) || !memcmp(p, "<th", 3)) in_cell = p[3] == '>' || p[3] == ' ';
      else if (!memcmp(p, "</t", 3)) in_cell = 0;
      *o++ = *p++;
    }
  }
  return o - out;
}
