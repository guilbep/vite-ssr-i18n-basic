#!/bin/sh
# build.sh: compiles the site builder to native/build/.
#
#   build.sh         optimized: `site`
#   build.sh dev     with tcc, in some 20 ms, without the assembly: `site-dev`
#   build.sh check   with AddressSanitizer and UndefinedBehaviorSanitizer, and pages made both ways: `site-check`
set -e
cd "$(dirname "$0")"
mkdir -p build
sources="site.c markdown.c vendor/md4c/md4c.c vendor/md4c/md4c-html.c vendor/md4c/entity.c"
# Starts 0.5 ms sooner (macOS has no static programs)
STATIC=$([ "$(uname)" = Linux ] && echo -static || true)
case "${1:-release}" in
  release) ${CC:-cc} -O3 $STATIC $CFLAGS $sources index-*.S -lpthread -o build/site ;;
  dev) ${TCC:-tcc} -DNO_ASSEMBLY $sources -lpthread -o build/site-dev ;;
  check) ${CC:-cc} -O1 -g -DCHECK_PLANS -fsanitize=address,undefined -fno-sanitize-recover=all $sources index-*.S -lpthread -o build/site-check ;;
  *) echo "usage: build.sh [release|dev|check]" >&2; exit 2 ;;
esac
