#!/bin/sh
# build.sh: compiles the site builder to native/build/.
#
#   build.sh         optimized: `site`, and `bench`
#   build.sh dev     with tcc, in some 20 ms, without the assembly: `site-dev`
#   build.sh check   with AddressSanitizer and UndefinedBehaviorSanitizer, and
#                    pages made both ways: `site-check`, `fuzz` and `minify-check`
set -e
cd "$(dirname "$0")"
mkdir -p build
markdown="markdown.c vendor/md4c/md4c.c vendor/md4c/md4c-html.c vendor/md4c/entity.c"
# Starts 0.5 ms sooner (macOS has no static programs)
static=$([ "$(uname)" = Linux ] && echo -static || true)
case "${1:-release}" in
  release)
    ${CC:-cc} -O3 $static $CFLAGS site.c $markdown *.S -lpthread -o build/site
    ${CC:-cc} -O3 $CFLAGS bench.c $markdown *.S -o build/bench
    ;;
  dev) ${TCC:-tcc} -DNO_ASSEMBLY site.c $markdown -lpthread -o build/site-dev ;;
  check)
    flags="-O1 -g -fsanitize=address,undefined -fno-sanitize-recover=all"
    ${CC:-cc} $flags -DCHECK_PLANS site.c $markdown *.S -lpthread -o build/site-check
    ${CC:-cc} $flags fuzz.c $markdown *.S -o build/fuzz
    ${CC:-cc} $flags minify-check.c -o build/minify-check
    ;;
  *) echo "usage: build.sh [release|dev|check]" >&2; exit 2 ;;
esac
