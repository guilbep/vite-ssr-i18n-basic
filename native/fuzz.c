// fuzz.c: on random pages, the fast converter gives what the complete one does
// once minified, or gives up. Usage: fuzz [seconds] [files…]
#include "html.h"
#include "markdown.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

static const char *PARTS[] = {
  "word", "a", "Été", "naïve", "— ", "“q”", "x", "42", "1", " ", " ", " ", " ", " ", "  ", "\n", "\n", "\n", "\n\n", "\n\n", "\n\n", "\n\n",
  "\n  - ", "\n  - ", "\n    - ", "\n   - ", "\n  1. ", "\n> ", "\n> ", " (~5", " ~$5", " ~ab", "**~5", " <5", " <5%", " < ", " @a", "| |", "|  | a |",
  "# ", "## ", "### ", "#", "- ", "- ", "\n- ", "\n- ", "* ", "+ ", "1. ", "2) ", "> ", "    ", "\t", "\n```\n", "\n```js\n", "```", "~~~", "~", "~~", "~5", " ~80 %",
  "`code`", "`a < b`", "`", "``", "*", "*", "**", "**", "*em*", "**strong**", "_em_", "__strong__", "**_x_**", "_", "__", "snake_case", "(", ")", "[", "]", "](", "[link](page.md)",
  "[a *b*](x.html#y)", "[`c`](https://example.com/a_b)", "![img](a.png)", "|", "| ", " |", "\n| a | b |\n| - | - |\n| c | d |\n", "\n|---|---|\n", "| **x** | `y` |\n",
  "&", "&amp;", "<", ">", "<b>", "</b>", "\"", "'", "\\", "\\*", "!", "!", ":", "http://a.b", "https://example.com", "www.a.b", "me@a.b", "@", "---", "===", "\n---\n",
  ".", ",", ";", "?", "%", "$", "/", "=", "^", "{", "}", "[ ] ", "[x] ", "\r", "[a]: b\n", "é", " a", "a ",
};
static const char *PLAIN[] = {
  "word ", "Some words, and more. ", "a (b) ", "it's 42 % ", "Été — ", "*em* ", "**strong** ", "`code` ", "[link](page.md) ", "[a b](https://example.com/x) ",
  "word\n", "end.\n\n", "end\n\n", "\n\n## Title\n\n", "\n\n- item ", "\n- item ", "\n  - inner ", "\n\n1. one ", "\n2. two ", "\n\n> quote ", "\n> more ",
  "\n\n| a | b |\n| - | - |\n| c | d |\n", "| `x` | **y** |\n", "\n\n```js\ncode < 1\n```\n\n", "x < y ", "a & b ", "\"quoted\" ", "snake_case ", "~5 ",
};
#define COUNT (sizeof(PARTS) / sizeof(*PARTS))

static char page[1 << 20], a[1 << 23], b[1 << 23], b2[1 << 23];
static Markdown *m;

static int check(size_t size) {
  memset(page + size, 0, MD_SLACK);
  size_t n = md_fast(m, page, size, a);
  if (n == (size_t)-1) return 0;
  if (md_level) {
    int level = md_level;
    md_level = 0;
    size_t without = md_fast(m, page, size, b);
    md_level = level;
    if (without != n || memcmp(a, b, n)) printf("The assembly makes a difference:\n%s\n", page), exit(1);
  }
  size_t c = minify_html((Str){b, md_complete(m, page, size, b)}, b2);
  memcpy(b, b2, c);
  size_t links, found = 0;
  const MdLink *link = md_links(m, &links);
  for (const char *p = a; n == c && (p = memmem(p, a + n - p, "href=\"", 6)); found++) {
    p += 6;
    if (found == links || a + link[found].at != p || p[link[found].size] != '"') c = 0;
  }
  if (n == c && found == links && !memcmp(a, b, n)) return 1;
  a[n] = b[c] = 0;
  printf("Different.\n--- source\n%s\n--- fast\n%s\n--- complete\n%s\n", page, a, b);
  exit(1);
}

// `render`: pages from standard input to their HTML, each ended by a zero byte
static int render(void) {
  size_t size = 0;
  for (int c; (c = getchar()) != EOF;) {
    if (c) {
      page[size++] = c;
      continue;
    }
    if (size && page[size - 1] != '\n') page[size++] = '\n';
    memset(page + size, 0, MD_SLACK);
    size_t n = md_fast(m, page, size, a);
    if (n == (size_t)-1) n = minify_html((Str){b, md_complete(m, page, size, b)}, a);
    fwrite(a, 1, n, stdout);
    putchar(0);
    size = 0;
  }
  return 0;
}

// `parts`: what the random pages are made of, for compare.mjs
int main(int argc, char **argv) {
  md_start();
  m = md_new();
  if (argc > 1 && !strcmp(argv[1], "render")) return render();
  if (argc > 1 && !strcmp(argv[1], "parts")) {
    for (size_t i = 0; i < COUNT; i++) fwrite(PARTS[i], 1, strlen(PARTS[i]) + 1, stdout);
    return 0;
  }
  int fast = 0, best = md_level;
  for (int i = 2; i < argc; i++) {
    FILE *f = fopen(argv[i], "rb");
    size_t size = fread(page, 1, sizeof(page) - MD_SLACK - 1, f);
    fclose(f);
    page[size] = 0;
    char *body = strncmp(page, "---\n", 4) ? NULL : strstr(page + 4, "\n---\n");
    if (body) memmove(page, body + 5, size -= body + 5 - page);
    if (size && page[size - 1] != '\n') page[size++] = '\n';
    fast += check(size);
  }
  if (argc > 2) printf("%d files, %d by the fast converter: the same\n", argc - 2, fast);
  unsigned seed = time(NULL) * 1000 + getpid() % 1000;
  srand(seed);
  long pages = 0, same = 0;
  time_t stop = time(NULL) + (argc > 1 ? atoi(argv[1]) : 10);
  while (time(NULL) < stop) {
    for (int k = 0; k < 1000; k++, pages++) {
      size_t size = 0, limit = 1 + rand() % 24, range = rand() % 3 ? COUNT : 79;
      int plain = rand() % 2; // mostly words, with a few of the parts in between
      while (limit--) {
        if (plain) {
          const char *part = PLAIN[rand() % (sizeof(PLAIN) / sizeof(*PLAIN))];
          while (*part == '\n' && size && page[size - 1] == ' ') size--;
          size += strlen(strcpy(page + size, part));
        }
        if (!plain || rand() % 16 == 0) size += strlen(strcpy(page + size, PARTS[rand() % range]));
      }
      while (plain && size && page[size - 1] == ' ') size--;
      page[size++] = '\n';
      md_level = best - rand() % (best + 1); // with the assembly and without
      same += check(size);
    }
  }
  printf("%ld random pages, %ld by the fast converter: the same (seed %u)\n", pages, same, seed);
}
