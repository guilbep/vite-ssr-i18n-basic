// base.h: strings, buffers, files and JSON. Nothing is freed: the program ends
// when the site is built.
#pragma once
#define _GNU_SOURCE
#include <dirent.h>
#include <errno.h>
#include <fcntl.h>
#include <stdarg.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>
#include <sys/stat.h>
#include <unistd.h>

#ifndef __has_feature
#define __has_feature(x) 0
#endif
#if defined(__SANITIZE_ADDRESS__) || __has_feature(address_sanitizer)
const char *__asan_default_options(void) { return "detect_leaks=0"; }
#endif

typedef struct { const char *p; size_t n; } Str;
typedef struct { char *p; size_t n, room; } Buf;

#define S(literal) ((Str){literal, sizeof(literal) - 1})
#define ARG(s) (int)(s).n, (s).p // for %.*s

static void fail(const char *format, ...) {
  va_list args;
  va_start(args, format);
  fputs("error: ", stderr);
  vfprintf(stderr, format, args);
  fputc('\n', stderr);
  exit(1);
}

#ifdef __TINYC__ // it has none, so site.c starts no threads with it
#define PER_THREAD
static int set_once(int *flag) { return (*flag)++; }
#define SET_ONCE(flag) set_once(&(flag))
#else
#define PER_THREAD __thread
#define SET_ONCE(flag) __atomic_exchange_n(&(flag), 1, __ATOMIC_RELAXED) // what it was
#endif

// Zeroed memory. Small pieces come from one block: there are many.
static void *alloc(size_t size) {
  static PER_THREAD struct { char *p; size_t left; } block;
  size = (size + 15) & ~(size_t)15;
#ifndef CHECK_PLANS // the sanitizers see more when each has its own
  if (size <= 1024) {
    if (block.left < size) {
      if (!(block.p = calloc(1, block.left = 1 << 16))) fail("out of memory");
    }
    block.left -= size;
    block.p += size;
    return block.p - size;
  }
#endif
  void *p = calloc(1, size ? size : 1);
  if (!p) fail("out of memory");
  return p;
}

static Str str(const char *text) { return (Str){text, strlen(text)}; }
static int same(Str a, Str b) { return a.n == b.n && (!a.n || !memcmp(a.p, b.p, a.n)); }
static int starts(Str s, Str with) { return s.n >= with.n && (!with.n || !memcmp(s.p, with.p, with.n)); }
static int ends(Str s, Str with) { return s.n >= with.n && (!with.n || !memcmp(s.p + s.n - with.n, with.p, with.n)); }
static Str from(Str s, size_t i) { return (Str){s.p + i, s.n - i}; }
static int blank(char c) { return c == ' ' || (c >= 9 && c <= 13); }
static Str trim(Str s) {
  while (s.n && blank(*s.p)) s = from(s, 1);
  while (s.n && blank(s.p[s.n - 1])) s.n--;
  return s;
}
static int compare(Str a, Str b) {
  size_t n = a.n < b.n ? a.n : b.n;
  int order = n ? memcmp(a.p, b.p, n) : 0;
  return order ? order : (a.n > b.n) - (a.n < b.n);
}
static char *zero_ended(Str s) {
  char *copy = alloc(s.n + 1);
  memcpy(copy, s.p, s.n);
  return copy;
}
static Str text(const char *format, ...) {
  va_list args;
  char *p;
  va_start(args, format);
  int n = vasprintf(&p, format, args);
  if (n < 0) fail("out of memory");
  return (Str){p, n};
}

// The texts one after the other, and a zero byte
#define GLUE(...) glue((Str[]){__VA_ARGS__}, sizeof((Str[]){__VA_ARGS__}) / sizeof(Str))
static Str glue(const Str *parts, size_t count) {
  size_t n = 0;
  for (size_t i = 0; i < count; i++) n += parts[i].n;
  char *p = alloc(n + 1), *o = p;
  for (size_t i = 0; i < count; i++) {
    if (parts[i].n) memcpy(o, parts[i].p, parts[i].n);
    o += parts[i].n;
  }
  return (Str){p, n};
}

static void reserve(Buf *b, size_t more) {
  if (b->n + more <= b->room) return;
  b->room = (b->n + more) * 2 + 64;
  if (!(b->p = realloc(b->p, b->room))) fail("out of memory");
}
static void add(Buf *b, Str s) {
  reserve(b, s.n);
  if (s.n) memcpy(b->p + b->n, s.p, s.n);
  b->n += s.n;
}
static void add_char(Buf *b, char c) {
  reserve(b, 1);
  b->p[b->n++] = c;
}
static Str as_str(Buf b) { return (Str){b.p, b.n}; }

// Text of a page or attribute: what Eta escapes, the same way
static void add_escaped(Buf *b, Str s) {
  for (size_t i = 0; i < s.n; i++) {
    switch (s.p[i]) {
      case '&': add(b, S("&amp;")); break;
      case '<': add(b, S("&lt;")); break;
      case '>': add(b, S("&gt;")); break;
      case '"': add(b, S("&quot;")); break;
      case '\'': add(b, S("&#39;")); break;
      default: add_char(b, s.p[i]);
    }
  }
}

#ifdef __APPLE__ // what it lacks
#define MSG_NOSIGNAL 0
static void *memrchr(const void *p, int c, size_t n) {
  for (const char *s = p; n--;) if (s[n] == (char)c) return (char *)s + n;
  return NULL;
}
#endif

// ---- Files

#ifdef __APPLE__
#define st_mtim st_mtimespec
#endif
static int64_t modified(const char *path) { // in nanoseconds; 0: there is none
  struct stat s;
  if (stat(path, &s) || !S_ISREG(s.st_mode)) return 0;
  return s.st_mtim.tv_sec * 1000000000LL + s.st_mtim.tv_nsec;
}

// Appends the file, and leaves `slack` zero bytes after it. 0: there is none.
static int read_into(Buf *b, const char *path, size_t slack) {
  int f = open(path, O_RDONLY);
  if (f < 0) {
    if (errno == ENOENT) return 0;
    fail("%s: %s", path, strerror(errno));
  }
  struct stat s;
  if (fstat(f, &s)) fail("%s: %s", path, strerror(errno));
  reserve(b, s.st_size + slack);
  ssize_t n;
  size_t end = b->n + s.st_size;
  while (b->n < end && (n = read(f, b->p + b->n, end - b->n)) > 0) b->n += n;
  close(f);
  memset(b->p + b->n, 0, slack);
  return 1;
}

static void make_folder_of(const char *path) {
  char copy[4096];
  if (strlen(path) >= sizeof(copy)) fail("%s: too long", path);
  strcpy(copy, path);
  for (char *p = copy + 1; (p = strchr(p, '/')); p++) {
    *p = 0;
    mkdir(copy, 0777);
    *p = '/';
  }
}

static void write_file(const char *path, Str content) {
  off_t size = content.n;
  // Without O_TRUNC: ext4 waits for the disk when a file is emptied and written
  // again, which took 4 times as long as all the rest
  int f = open(path, O_WRONLY | O_CREAT, 0666);
  if (f < 0 && errno == ENOENT) {
    make_folder_of(path);
    f = open(path, O_WRONLY | O_CREAT, 0666);
  }
  if (f < 0) fail("%s: %s", path, strerror(errno));
  while (content.n) {
    ssize_t n = write(f, content.p, content.n);
    if (n < 0) fail("%s: %s", path, strerror(errno));
    content = from(content, n);
  }
  struct stat s;
  if (!fstat(f, &s) && s.st_size > size && ftruncate(f, size)) fail("%s: %s", path, strerror(errno));
  close(f);
}

typedef struct { Str *items; size_t count, room; } List;
static void push(List *list, Str s) {
  if (list->count == list->room) {
    list->room = list->room * 2 + 16;
    list->items = realloc(list->items, list->room * sizeof(Str));
  }
  list->items[list->count++] = s;
}

// Files at any depth, relative to `root`
static void find_files(List *list, const char *root, Str folder, int hidden) {
  DIR *d = opendir(GLUE(str(root), S("/"), folder).p);
  if (!d) return;
  for (struct dirent *e; (e = readdir(d));) {
    if (e->d_name[0] == '.' && (!hidden || !e->d_name[1] || !strcmp(e->d_name, ".."))) continue;
    Str path = GLUE(folder, str(e->d_name));
    int type = e->d_type;
    if (type != DT_REG && type != DT_DIR) { // a link, or a file system without types
      struct stat s;
      if (stat(GLUE(str(root), S("/"), path).p, &s)) continue;
      type = S_ISDIR(s.st_mode) ? DT_DIR : DT_REG;
    }
    if (type == DT_DIR) find_files(list, root, GLUE(path, S("/")), hidden);
    else push(list, path);
  }
  closedir(d);
}
static int by_text(const void *a, const void *b) { return compare(*(const Str *)a, *(const Str *)b); }
static List sorted_files(const char *root, int hidden) {
  List list = {0};
  find_files(&list, root, S(""), hidden);
  if (list.count) qsort(list.items, list.count, sizeof(Str), by_text);
  return list;
}
static List files_in(const char *root) { return sorted_files(root, 0); }

// ---- JSON

typedef struct Json {
  char type; // '{' '[' '"' or 'x' for the rest, which `text` has as it was
  Str key, text;
  struct Json *child, *next;
} Json;
typedef struct { const char *p, *end, *file; } JsonIn;

static void json_fail(JsonIn *in) { fail("%s is not valid JSON near \"%.20s\"", in->file, in->p); }
static void json_space(JsonIn *in) { while (in->p < in->end && blank(*in->p)) in->p++; }

static Str json_string(JsonIn *in) {
  Buf b = {0};
  for (in->p++; in->p < in->end && *in->p != '"'; in->p++) {
    if (*in->p != '\\') { add_char(&b, *in->p); continue; }
    char c = *++in->p;
    static const char NAMES[] = "\"\\/bfnrt", MEANT[] = "\"\\/\b\f\n\r\t";
    const char *name = c ? strchr(NAMES, c) : NULL;
    if (name) {
      add_char(&b, MEANT[name - NAMES]);
      continue;
    }
    unsigned code, second;
    if (c != 'u' || sscanf(in->p + 1, "%4x", &code) != 1) json_fail(in);
    in->p += 4;
    if (code >= 0xD800 && code < 0xDC00 && sscanf(in->p + 1, "\\u%4x", &second) == 1) {
      code = 0x10000 + ((code - 0xD800) << 10) + (second - 0xDC00);
      in->p += 6;
    }
    char u[4];
    int n = 0;
    if (code < 0x80) u[n++] = code;
    else if (code < 0x800) u[n++] = 0xC0 | code >> 6;
    else if (code < 0x10000) u[n++] = 0xE0 | code >> 12, u[n++] = 0x80 | (code >> 6 & 63);
    else u[n++] = 0xF0 | code >> 18, u[n++] = 0x80 | (code >> 12 & 63), u[n++] = 0x80 | (code >> 6 & 63);
    if (code >= 0x80) u[n++] = 0x80 | (code & 63);
    add(&b, (Str){u, n});
  }
  if (in->p >= in->end) json_fail(in);
  in->p++;
  return as_str(b);
}

static Json *json_value(JsonIn *in, int depth) {
  Json *json = alloc(sizeof(Json));
  json_space(in);
  if (in->p >= in->end || depth > 100) json_fail(in);
  char c = json->type = *in->p;
  if (c == '"') {
    json->text = json_string(in);
  } else if (c == '{' || c == '[') {
    char close = c == '{' ? '}' : ']';
    Json **last = &json->child;
    in->p++;
    for (json_space(in); *in->p != close; json_space(in)) {
      Str key = {0};
      if (json->child) {
        if (*in->p++ != ',') json_fail(in);
        json_space(in);
      }
      if (c == '{') {
        if (*in->p != '"') json_fail(in);
        key = json_string(in);
        json_space(in);
        if (*in->p++ != ':') json_fail(in);
      }
      *last = json_value(in, depth + 1);
      (*last)->key = key;
      last = &(*last)->next;
    }
    in->p++;
  } else {
    const char *start = in->p;
    while (in->p < in->end && (*in->p == '-' || *in->p == '+' || *in->p == '.' || (*in->p >= '0' && *in->p <= '9') ||
                               (*in->p >= 'A' && *in->p <= 'z'))) in->p++;
    if (in->p == start) json_fail(in);
    json->type = 'x';
    json->text = (Str){start, in->p - start};
  }
  return json;
}

static Json *read_json(const char *path) { // NULL: there is none
  Buf b = {0};
  if (!read_into(&b, path, 16)) return NULL;
  JsonIn in = {b.p, b.p + b.n, path};
  Json *json = json_value(&in, 0);
  json_space(&in);
  if (in.p < in.end) json_fail(&in);
  return json;
}

static Json *get(Json *json, Str key) {
  if (!json || (json->type != '{' && json->type != '[')) return NULL;
  if (json->type == '{') {
    for (Json *c = json->child; c; c = c->next) if (same(c->key, key)) return c;
    return NULL;
  }
  char *end;
  long at = strtol(zero_ended(key), &end, 10);
  if (*end || !key.n) return NULL;
  Json *c = json->child;
  while (c && at--) c = c->next;
  return c;
}
static Json *get_path(Json *json, Str path) { // `about.paragraphs.0`
  while (json) {
    const char *dot = memchr(path.p, '.', path.n);
    if (!dot) return get(json, path);
    json = get(json, (Str){path.p, dot - path.p});
    path = from(path, dot + 1 - path.p);
  }
  return NULL;
}
static int is_text(Json *json) { return json && json->type == '"'; }
static int is(Json *json, const char *word) { return json && json->type == 'x' && same(json->text, str(word)); }
// The text, or the one for this language in `{ "en": …, "fr": … }`
static Str text_for(Json *json, Str locale) {
  if (json && json->type == '{') json = get(json, locale) ? get(json, locale) : get(json, S("default"));
  return is_text(json) ? json->text : (Str){0};
}
