// bench <files…>: how long the Markdown converters take, with each assembly.
#include "base.h"
#include "html.h"
#include "markdown.h"
#include <time.h>

static double now(void) {
  struct timespec t;
  clock_gettime(CLOCK_MONOTONIC, &t);
  return t.tv_sec * 1e3 + t.tv_nsec / 1e6;
}

int main(int argc, char **argv) {
  md_start();
  Markdown *m = md_new();
  int count = argc - 1, best = md_level;
  Buf *pages = alloc(argc * sizeof(Buf));
  size_t bytes = 0, largest = 0;
  for (int i = 0; i < count; i++) {
    Buf b = {0};
    read_into(&b, argv[i + 1], MD_SLACK + 1);
    const char *body = starts(as_str(b), S("---\n")) ? memmem(b.p + 4, b.n - 4, "\n---\n", 5) : NULL;
    if (body) add(&pages[i], from(as_str(b), body + 5 - b.p));
    else pages[i] = b;
    if (pages[i].n && pages[i].p[pages[i].n - 1] != '\n') add_char(&pages[i], '\n');
    reserve(&pages[i], MD_SLACK);
    memset(pages[i].p + pages[i].n, 0, MD_SLACK);
    bytes += pages[i].n;
    if (pages[i].n > largest) largest = pages[i].n;
  }
  char *out = alloc(MD_ROOM(largest)), *small = alloc(MD_ROOM(largest));
#ifdef __aarch64__
  static const char *NAMES[] = {"C", "NEON"};
#else
  static const char *NAMES[] = {"C", "AVX2", "AVX-512", "AVX-512 VBMI2"};
#endif
  for (int level = -1; level <= best; level++) {
    double least = 1e9;
    int fast = 0;
    for (int round = 0; round < 25; round++) {
      double start = now();
      fast = 0;
      md_level = level < 0 ? 0 : level;
      for (int i = 0; i < count; i++) {
        size_t n = level < 0 ? (size_t)-1 : md_fast(m, pages[i].p, pages[i].n, out);
        if (n != (size_t)-1) { fast++; continue; }
        n = md_complete(m, pages[i].p, pages[i].n, out);
        minify_html((Str){out, n}, small);
      }
      if (now() - start < least) least = now() - start;
    }
    printf("%-24s %7.2f ms  %5.0f MB/s", level < 0 ? "md4c and minifying" : text("fast, %s", NAMES[level]).p, least,
           bytes / 1e3 / least);
    if (level >= 0) printf("  (%d of %d files by the fast converter)", fast, count);
    putchar('\n');
  }
}
