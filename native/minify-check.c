// minify-check html|css|js: minifies texts from stdin, each ended by a zero byte.
// For minify-check.mjs.
#include "html.h"

int main(int argc, char **argv) {
  Buf in = {0};
  ssize_t n;
  do {
    reserve(&in, 1 << 20);
    n = read(0, in.p + in.n, 1 << 20);
    if (n > 0) in.n += n;
  } while (n > 0);
  for (size_t at = 0; at < in.n;) {
    // In memory of its own, for the sanitizer to see what is read outside
    size_t size = strlen(in.p + at);
    char *copy = malloc(size + 1), *out = malloc(size + 1);
    memcpy(copy, in.p + at, size);
    const char *kind = argc > 1 ? argv[1] : "html";
    Str result = !strcmp(kind, "css")  ? minify_css((Str){copy, size})
                 : !strcmp(kind, "js") ? minify_js((Str){copy, size})
                                       : (Str){out, minify_html((Str){copy, size}, out)};
    if (result.n) fwrite(result.p, 1, result.n, stdout);
    putchar(0);
    at += size + 1;
  }
}
