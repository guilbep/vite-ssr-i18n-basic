// markdown.h: Markdown to HTML, the same as the plugin makes.
#pragma once
#include <stddef.h>

// Room to have after the text (which ends with "\n") and in the output
#define MD_SLACK 512
#define MD_ROOM(size) ((size) * 8 + 4096)

typedef struct Markdown Markdown; // what one thread works with
Markdown *md_new(void);

// Returns the size of the HTML written to `out`
size_t md_render(Markdown *, const char *text, size_t size, char *out);

// The fast converter alone: (size_t)-1 when the text needs the complete one
size_t md_fast(Markdown *, const char *text, size_t size, char *out);
size_t md_complete(Markdown *, const char *text, size_t size, char *out);
extern int md_use_avx512; // -1: find out
