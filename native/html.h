// html.h: what the plugin does to finished text: minify HTML and CSS, as
// minify-html.js and minify-assets.js.
#pragma once
#include "base.h"

static int letter(char c) { return (unsigned)((c | 32) - 'a') < 26; }
static int html_space(char c) { return c == ' ' || c == '\n' || c == '\t' || c == '\r' || c == '\f'; }

static const char *VERBATIM[] = {"script", "style", "pre", "textarea", "title", "iframe", "noscript",
                                 "noembed", "noframes", "xmp", "plaintext", NULL};

// Where the tag ends whose name ends at p
static const char *end_of_tag(const char *p, const char *end) {
  int after_equals = 0;
  for (; p < end; p++) {
    if (*p == '>') return p + 1;
    if (after_equals && (*p == '"' || *p == '\'')) {
      if (!(p = memchr(p + 1, *p, end - p - 1))) return end;
      after_equals = 0;
    } else if (*p == '=') {
      after_equals = 1;
    } else if (!html_space(*p)) {
      after_equals = 0;
    }
  }
  return end;
}

// `out` has room for as much as `html`. Returns the size.
static size_t minify_html(Str html, char *out) {
  const char *p = html.p, *end = p + html.n, *kept = p;
  char *o = out;
  int ends_with_space = 0;
#define SKIP(start, to) (memmove(o, kept, (start) - kept), o += (start) - kept, kept = (to))
  while (p < end) {
    const char *start = p++;
    char c = *start;
    if (html_space(c)) {
      while (p < end && html_space(*p)) p++;
      if (ends_with_space) {
        SKIP(start, p);
      } else if (c == ' ') {
        if (p > start + 1) SKIP(start + 1, p);
      } else {
        SKIP(start, p);
        *o++ = ' ';
      }
      ends_with_space = 1;
      continue;
    }
    int before = ends_with_space;
    ends_with_space = 0;
    if (c != '<') {
      while (p < end && ((unsigned char)*p > '<' || (*p > ' ' && *p != '<') || (unsigned char)*p >= 0x80)) p++;
      continue;
    }
    if (p == end) break;
    int closes = *p == '/';
    if (p + closes < end && letter(p[closes])) {
      const char *name = p + closes, *q = name + 1;
      while (q < end && *q != '>' && *q != '/' && !blank(*q)) q++;
      p = end_of_tag(q, end);
      if (closes) continue;
      size_t size = q - name;
      for (const char **v = VERBATIM; *v; v++) {
        if (strlen(*v) != size || strncasecmp(*v, name, size)) continue;
        // Up to its end tag, as it is
        for (;; p++) {
          p = memchr(p, '<', end - p);
          if (!p) { p = end; break; }
          if (p + size + 2 > end || p[1] != '/' || strncasecmp(p + 2, *v, size)) continue;
          if (p + size + 2 < end && !strchr("/>", p[size + 2]) && !blank(p[size + 2])) continue;
          break;
        }
        break;
      }
      continue;
    }
    if (end - start >= 4 && !memcmp(start, "<!--", 4)) {
      const char *q = start + 4;
      if (q < end && *q == '>') q++;
      else if (q + 1 < end && q[0] == '-' && q[1] == '>') q += 2;
      else {
        for (;; q++) {
          q = memmem(q, end - q, "--", 2);
          if (!q) { q = end; break; }
          if (q + 2 < end && q[2] == '>') { q += 3; break; }
          if (q + 3 < end && q[2] == '!' && q[3] == '>') { q += 4; break; }
        }
      }
      const char *s = start + 4;
      int keep = (s < end && *s == '!') || (end - s >= 3 && !strncasecmp(s, "[if", 3)) || q[-1] != '>';
      p = q;
      if (!keep) {
        ends_with_space = before;
        SKIP(start, p);
      }
      continue;
    }
    if (*p == '!' || *p == '?' || *p == '/') {
      p = memchr(p, '>', end - p);
      p = p ? p + 1 : end;
    }
  }
  SKIP(end, end);
#undef SKIP
  size_t n = o - out, lead = 0;
  while (n && blank(out[n - 1])) n--;
  while (lead < n && blank(out[lead])) lead++;
  if (lead) memmove(out, out + lead, n -= lead);
  return n;
}

static Str minify_css(Str css) {
  Buf b = {0};
  int space = 0, verbatim = 0; // whether the last byte is part of a string
#define LAST (b.n && !verbatim ? b.p[b.n - 1] : 0)
  for (size_t i = 0; i < css.n;) {
    const char *p = css.p + i;
    size_t left = css.n - i, n = 0;
    if (left > 1 && p[0] == '/' && p[1] == '*') {
      const char *close = memmem(p + 2, left - 2, "*/", 2);
      i = close ? (size_t)(close + 2 - css.p) : css.n;
      continue;
    }
    if (*p == '"' || *p == '\'') {
      for (n = 1; n < left && p[n] != *p; n++) n += p[n] == '\\';
      n = n < left ? n + 1 : 0;
    } else if (left > 4 && !strncasecmp(p, "url(", 4)) {
      size_t q = 4;
      while (q < left && blank(p[q])) q++;
      const char *close = q < left && p[q] != '"' && p[q] != '\'' ? memchr(p + q + 1, ')', left - q - 1) : NULL;
      if (close) n = close + 1 - p;
    }
    if (n) {
      if (space && !(LAST && strchr("{};,:", LAST))) add_char(&b, ' ');
      add(&b, (Str){p, n});
      space = 0;
      verbatim = 1;
      i += n;
      continue;
    }
    i++;
    if (blank(*p)) { space = 1; continue; }
    if (*p == '}' || *p == '{') {
      if (*p == '}' && LAST == ';') b.n--;
    } else if (space && !(LAST && strchr("{};,:", LAST))) {
      add_char(&b, ' ');
    }
    space = verbatim = 0;
    add_char(&b, *p);
  }
#undef LAST
  return trim(as_str(b));
}

// The first 8 digits of the MD5, which the plugin puts in file names
static Str short_hash(Str data) {
  static const uint32_t K[64] = {
    0xd76aa478,0xe8c7b756,0x242070db,0xc1bdceee,0xf57c0faf,0x4787c62a,0xa8304613,0xfd469501,0x698098d8,0x8b44f7af,0xffff5bb1,
    0x895cd7be,0x6b901122,0xfd987193,0xa679438e,0x49b40821,0xf61e2562,0xc040b340,0x265e5a51,0xe9b6c7aa,0xd62f105d,0x02441453,
    0xd8a1e681,0xe7d3fbc8,0x21e1cde6,0xc33707d6,0xf4d50d87,0x455a14ed,0xa9e3e905,0xfcefa3f8,0x676f02d9,0x8d2a4c8a,0xfffa3942,
    0x8771f681,0x6d9d6122,0xfde5380c,0xa4beea44,0x4bdecfa9,0xf6bb4b60,0xbebfbc70,0x289b7ec6,0xeaa127fa,0xd4ef3085,0x04881d05,
    0xd9d4d039,0xe6db99e5,0x1fa27cf8,0xc4ac5665,0xf4292244,0x432aff97,0xab9423a7,0xfc93a039,0x655b59c3,0x8f0ccc92,0xffeff47d,
    0x85845dd1,0x6fa87e4f,0xfe2ce6e0,0xa3014314,0x4e0811a1,0xf7537e82,0xbd3af235,0x2ad7d2bb,0xeb86d391};
  static const char R[4][4] = {{7, 12, 17, 22}, {5, 9, 14, 20}, {4, 11, 16, 23}, {6, 10, 15, 21}};
  uint32_t h[4] = {0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476};
  size_t size = (data.n + 8) / 64 * 64 + 64;
  unsigned char *m = alloc(size);
  memcpy(m, data.p, data.n);
  m[data.n] = 0x80;
  for (int i = 0; i < 8; i++) m[size - 8 + i] = (uint64_t)data.n * 8 >> 8 * i;
  for (size_t at = 0; at < size; at += 64) {
    uint32_t w[16], a = h[0], b = h[1], c = h[2], d = h[3];
    for (int i = 0; i < 16; i++) w[i] = m[at + i * 4] | m[at + i * 4 + 1] << 8 | m[at + i * 4 + 2] << 16 | (uint32_t)m[at + i * 4 + 3] << 24;
    for (int i = 0; i < 64; i++) {
      uint32_t f;
      int g;
      if (i < 16) f = (b & c) | (~b & d), g = i;
      else if (i < 32) f = (d & b) | (~d & c), g = (5 * i + 1) % 16;
      else if (i < 48) f = b ^ c ^ d, g = (3 * i + 5) % 16;
      else f = c ^ (b | ~d), g = 7 * i % 16;
      f += a + K[i] + w[g];
      a = d, d = c, c = b;
      b += f << R[i / 16][i % 4] | f >> (32 - R[i / 16][i % 4]);
    }
    h[0] += a, h[1] += b, h[2] += c, h[3] += d;
  }
  return text("%02x%02x%02x%02x", h[0] & 255, h[0] >> 8 & 255, h[0] >> 16 & 255, h[0] >> 24);
}
