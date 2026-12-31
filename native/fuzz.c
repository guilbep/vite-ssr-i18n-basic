// fuzz.c: on random pages, the fast converter gives what the complete one does,
// or gives up. Usage: fuzz [seconds] [files…]
#include "markdown.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

static const char *PARTS[] = {
  "word", "a", "Été", "naïve", "— ", "“q”", "x", "42", "1", " ", " ", " ", " ", " ", "  ", "\n", "\n", "\n", "\n\n", "\n\n", "\n\n", "\n\n",
  "# ", "## ", "### ", "#", "- ", "- ", "\n- ", "\n- ", "* ", "+ ", "1. ", "2) ", "> ", "    ", "\t", "\n```\n", "\n```js\n", "```", "~~~", "~", "~~", "~5", " ~80 %",
  "`code`", "`a < b`", "`", "``", "*", "*", "**", "**", "*em*", "**strong**", "_em_", "__strong__", "**_x_**", "_", "__", "snake_case", "(", ")", "[", "]", "](", "[link](page.md)",
  "[a *b*](x.html#y)", "[`c`](https://example.com/a_b)", "![img](a.png)", "|", "| ", " |", "\n| a | b |\n| - | - |\n| c | d |\n", "\n|---|---|\n", "| **x** | `y` |\n",
  "&", "&amp;", "<", ">", "<b>", "</b>", "\"", "'", "\\", "\\*", "!", "!", ":", "http://a.b", "https://example.com", "www.a.b", "me@a.b", "@", "---", "===", "\n---\n",
  ".", ",", ";", "?", "%", "$", "/", "=", "^", "{", "}", "[ ] ", "[x] ", "\r", "[a]: b\n", "é", " a", "a ",
};
#define COUNT (sizeof(PARTS) / sizeof(*PARTS))

static char text[1 << 20], a[1 << 23], b[1 << 23];
static Markdown *m;

static int check(size_t size) {
  memset(text + size, 0, MD_SLACK);
  size_t n = md_fast(m, text, size, a);
  if (n == (size_t)-1) return 0;
  size_t c = md_complete(m, text, size, b);
  if (n == c && !memcmp(a, b, n)) return 1;
  a[n] = b[c] = 0;
  printf("Different.\n--- source\n%s\n--- fast\n%s\n--- complete\n%s\n", text, a, b);
  exit(1);
}

// `render`: pages from standard input to their HTML, each ended by a zero byte
static int render(void) {
  size_t size = 0;
  for (int c; (c = getchar()) != EOF;) {
    if (c) {
      text[size++] = c;
      continue;
    }
    if (size && text[size - 1] != '\n') text[size++] = '\n';
    memset(text + size, 0, MD_SLACK);
    size_t n = md_render(m, text, size, a);
    fwrite(a, 1, n, stdout);
    putchar(0);
    size = 0;
  }
  return 0;
}

// `parts`: what the random pages are made of, for compare.mjs
int main(int argc, char **argv) {
  m = md_new();
  if (argc > 1 && !strcmp(argv[1], "render")) return render();
  if (argc > 1 && !strcmp(argv[1], "parts")) {
    for (size_t i = 0; i < COUNT; i++) fwrite(PARTS[i], 1, strlen(PARTS[i]) + 1, stdout);
    return 0;
  }
  int fast = 0;
  for (int i = 2; i < argc; i++) {
    FILE *f = fopen(argv[i], "rb");
    size_t size = fread(text, 1, sizeof(text) - MD_SLACK - 1, f);
    fclose(f);
    text[size] = 0;
    char *body = strncmp(text, "---\n", 4) ? NULL : strstr(text + 4, "\n---\n");
    if (body) memmove(text, body + 5, size -= body + 5 - text);
    if (size && text[size - 1] != '\n') text[size++] = '\n';
    fast += check(size);
  }
  if (argc > 2) printf("%d files, %d by the fast converter: the same\n", argc - 2, fast);
  unsigned seed = time(NULL);
  srand(seed);
  long pages = 0, same = 0;
  time_t stop = time(NULL) + (argc > 1 ? atoi(argv[1]) : 10);
  while (time(NULL) < stop) {
    for (int k = 0; k < 1000; k++, pages++) {
      // Often only the first parts, so that more pages are plain enough
      size_t size = 0, limit = 1 + rand() % 24, range = rand() % 3 ? COUNT : 62;
      while (limit--) {
        const char *part = PARTS[rand() % range];
        size += strlen(strcpy(text + size, part));
      }
      text[size++] = '\n';
      same += check(size);
    }
  }
  printf("%ld random pages, %ld by the fast converter: the same (seed %u)\n", pages, same, seed);
}
