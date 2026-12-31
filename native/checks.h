// checks.h: mistakes that leave a page looking fine: translations that are
// missing, and links to nothing. As plugins/utils/site-checks.js.
#pragma once

#define MOST_SHOWN 20

// As static hosts look a path up
static int leads_to_file(Str path) {
  Str name = decoded(path);
  if (ends(name, S("/"))) return modified(text("dist%.*sindex.html", ARG(name)).p) != 0;
  return modified(text("dist%.*s", ARG(name)).p) || modified(text("dist%.*s.html", ARG(name)).p) ||
         modified(text("dist%.*s/index.html", ARG(name)).p);
}

static int by_link(const void *a, const void *b) {
  const Str *x = a, *y = b; // path, link, page
  int order = compare(x[0], y[0]);
  return order ? order : compare(x[2], y[2]);
}

// Returns how many there are
static int report(Worker *workers, int count) {
  List links = {0};
  for (int w = 0; w < count; w++) {
    for (size_t i = 0; i < workers[w].links.count; i++) push(&links, workers[w].links.items[i]);
  }
  if (links.count) qsort(links.items, links.count / 3, 3 * sizeof(Str), by_link);
  List problems = untranslated;
  for (size_t i = 0; i < links.count;) {
    Str *link = &links.items[i];
    int more = 0;
    for (i += 3; i < links.count && same(links.items[i], link[0]); i += 3) more += !same(links.items[i + 2], links.items[i - 1]);
    if (leads_to_file(link[0])) continue;
    Str written = same(link[0], link[1]) ? S("") : text(" (written \"%.*s\")", ARG(link[1]));
    Str others = more ? text(" and %d more", more) : S("");
    push(&problems, text("%.*s%.*s does not exist: linked from %.*s%.*s", ARG(link[0]), ARG(written), ARG(link[2]), ARG(others)));
  }
  if (!problems.count) return 0;
  printf("%zu problem%s found:\n", problems.count, problems.count > 1 ? "s" : "");
  for (size_t i = 0; i < problems.count && i < MOST_SHOWN; i++) printf("   %.*s\n", ARG(problems.items[i]));
  if (problems.count > MOST_SHOWN) printf("   … and %zu more\n", problems.count - MOST_SHOWN);
  return problems.count;
}
