// markdown.h: Markdown to HTML, the same as the plugin makes.
#pragma once
#include <stddef.h>

// Room to have after the text (which ends with "\n") and in the output
#define MD_SLACK 512
#define MD_ROOM(size) ((size) * 8 + 4096)

typedef struct Markdown Markdown; // what one thread works with
Markdown *md_new(void);

// Both return the size of the HTML that they write to `out`. The complete one
// knows all of CommonMark. The fast one returns (size_t)-1 when the text needs
// the complete one. What it writes is minified already, and md_links() has the
// links in it.
size_t md_complete(Markdown *, const char *text, size_t size, char *out);
size_t md_fast(Markdown *, const char *text, size_t size, char *out);

typedef struct { size_t at, size; } MdLink;
const MdLink *md_links(const Markdown *, size_t *count);

extern int md_use_avx512; // -1: find out
