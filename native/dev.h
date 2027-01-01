// dev.h: `site dev`: builds, serves dist/ on this machine alone, builds again
// at each change, and has the open pages reload. Included by site.c.
#include <arpa/inet.h>
#include <netinet/in.h>
#include <poll.h>
#include <signal.h>
#include <sys/socket.h>
#include <sys/wait.h>
#if defined(__linux__) && !defined(POLL_FILES)
#include <sys/inotify.h>
#endif

#define CONNECTIONS 128

// At the end of each page that is served
static const char RELOAD[] =
  "<script>(() => {\n"
  "  let lost;\n"
  "  const events = new EventSource('/.site/events');\n"
  "  events.onopen = () => lost && location.reload();\n"
  "  events.onerror = () => { lost = true; };\n"
  "  events.onmessage = ({ data }) => {\n"
  "    if (data === 'reload') return location.reload();\n"
  "    const box = document.getElementById('site-error') ?? document.body.appendChild(document.createElement('pre'));\n"
  "    box.id = 'site-error';\n"
  "    box.style = 'position:fixed;inset:auto 0 0;margin:0;padding:1rem;background:#b00020;color:#fff;white-space:pre-wrap;z-index:99999';\n"
  "    box.textContent = data;\n"
  "  };\n"
  "})();</script>";

typedef struct { int fd, listens; size_t n; char request[8192]; } Connection;
static Connection connections[CONNECTIONS];
static Str build_error;

static void send_all(int fd, Str s) {
  while (s.n) {
    ssize_t n = send(fd, s.p, s.n, MSG_NOSIGNAL);
    if (n <= 0) return;
    s = from(s, n);
  }
}
static void send_event(int fd, Str message) {
  Buf b = {0};
  while (message.n) add(&b, S("data: ")), add(&b, next_line(&message)), add_char(&b, '\n');
  add_char(&b, '\n');
  send_all(fd, as_str(b));
  free(b.p);
}

static const char *type_of(Str path) {
  static const char *TYPES[][2] = {
    {".html", "text/html; charset=utf-8"}, {".css", "text/css; charset=utf-8"}, {".js", "text/javascript; charset=utf-8"},
    {".mjs", "text/javascript; charset=utf-8"}, {".json", "application/json"}, {".xml", "application/xml"},
    {".webmanifest", "application/manifest+json"}, {".svg", "image/svg+xml"}, {".png", "image/png"}, {".jpg", "image/jpeg"},
    {".jpeg", "image/jpeg"}, {".webp", "image/webp"}, {".avif", "image/avif"}, {".gif", "image/gif"}, {".ico", "image/x-icon"},
    {".woff2", "font/woff2"}, {".woff", "font/woff"}, {".txt", "text/plain; charset=utf-8"}, {".md", "text/plain; charset=utf-8"},
    {".pdf", "application/pdf"}, {".mp4", "video/mp4"}, {".wasm", "application/wasm"},
  };
  for (size_t i = 0; i < sizeof(TYPES) / sizeof(*TYPES); i++) if (ends(path, str(TYPES[i][0]))) return TYPES[i][1];
  return "application/octet-stream";
}

// The file for a path, as static hosts find it; none: an empty text
static Str served_file(Str path) {
  Str name = decoded(path);
  if (!starts(name, S("/")) || memchr(name.p, 0, name.n) || memmem(name.p, name.n, "..", 2)) return S("");
  static const char *ENDS[] = {"", ".html", "/index.html", "index.html"};
  for (int i = 0; i < 4; i++) {
    Str file = GLUE(S("dist"), name, str(ENDS[i]));
    if (modified(file.p)) return file;
  }
  return S("");
}

// Only for names of this machine: another site cannot have its name lead here
static int is_local(Str request) {
  const char *host = strcasestr(request.p, "\r\nhost:");
  if (!host) return 0;
  Str name = trim(from((Str){host + 7, strcspn(host + 7, "\r")}, 0));
  const char *port = *name.p == '[' ? memchr(name.p, ']', name.n) : memchr(name.p, ':', name.n);
  if (port) name.n = port - name.p + (*name.p == '[');
  return same(name, S("localhost")) || same(name, S("127.0.0.1")) || same(name, S("[::1]")) || ends(name, S(".localhost"));
}

static void answer(Connection *c) { // c->request is complete
  Str request = {c->request, c->n}, line = next_line(&request), method = word(&line), path = word(&line);
  int is_head = same(method, S("HEAD"));
  const char *query = memchr(path.p, '?', path.n);
  if (query) path.n = query - path.p;
  const char *status = "200 OK";
  Buf body = {0};
  Str file = S("x.txt");
  if (!is_local((Str){c->request, c->n})) {
    status = "403 Forbidden";
    add(&body, S("This server is for this machine alone.\n"));
  } else if (!is_head && !same(method, S("GET"))) {
    status = "405 Method Not Allowed";
  } else if (same(path, S("/.site/events"))) {
    send_all(c->fd, S("HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nCache-Control: no-store\r\n\r\n"));
    c->listens = 1;
    if (build_error.n) send_event(c->fd, build_error);
    return;
  } else {
    file = served_file(path);
    if (!file.n) {
      status = "404 Not Found";
      size_t n = 1;
      while (n < path.n && path.p[n] != '/') n++; // the one of the language
      file = GLUE(S("dist"), (Str){path.p, path.n ? n : 0}, S("/404.html"));
      if (memmem(path.p, path.n, "..", 2) || !modified(file.p)) file = S("x.html"), add(&body, S("<p>There is no such page.</p>"));
    }
    if (!body.n) read_into(&body, file.p, 0);
    if (ends(file, S(".html"))) add(&body, S(RELOAD));
  }
  Str head = text("HTTP/1.1 %s\r\nContent-Type: %s\r\nContent-Length: %zu\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n", status,
                  type_of(file), body.n);
  send_all(c->fd, head);
  if (!is_head) send_all(c->fd, as_str(body));
  free((char *)head.p);
  free(body.p);
  shutdown(c->fd, SHUT_WR);
  close(c->fd);
  c->fd = -1;
}

static int build(void);

// In a process of its own, which may fail, and frees its memory by ending
static void build_apart(void) {
  int ends[2];
  if (pipe(ends)) fail("%s", strerror(errno));
  fflush(stdout);
  pid_t child = fork();
  if (child < 0) fail("%s", strerror(errno));
  if (!child) {
    dup2(ends[1], 2);
    close(ends[0]);
    exit(build());
  }
  close(ends[1]);
  Buf errors = {0};
  ssize_t n;
  do {
    reserve(&errors, 4096);
    n = read(ends[0], errors.p + errors.n, 4096);
    if (n > 0) errors.n += n;
  } while (n > 0);
  close(ends[0]);
  int status;
  waitpid(child, &status, 0);
  fwrite(errors.p, 1, errors.n, stderr);
  free((char *)build_error.p);
  build_error = (Str){0};
  if (status) build_error = errors.n ? as_str(errors) : text("The build failed: see the terminal.");
  else free(errors.p);
  for (int i = 0; i < CONNECTIONS; i++) {
    if (connections[i].fd >= 0 && connections[i].listens) send_event(connections[i].fd, status ? build_error : S("reload"));
  }
}

// ---- Changes

#if defined(__linux__) && !defined(POLL_FILES)
static int watcher = -1, root_watch;
static void watch(Str folder) {
  if (inotify_add_watch(watcher, folder.p, IN_CLOSE_WRITE | IN_MOVE | IN_DELETE | IN_CREATE | IN_ONLYDIR) < 0) return;
  DIR *d = opendir(folder.p);
  if (!d) return;
  for (struct dirent *e; (e = readdir(d));) {
    if (e->d_name[0] == '.' || (e->d_type != DT_DIR && e->d_type != DT_LNK && e->d_type != DT_UNKNOWN)) continue;
    char *path;
    if (asprintf(&path, "%.*s/%s", ARG(folder), e->d_name) < 0) break;
    watch(str(path));
    free(path);
  }
  closedir(d);
}
static void watch_all(void) { // again after each change: there may be new folders
  if (watcher < 0) {
    watcher = inotify_init1(IN_NONBLOCK | IN_CLOEXEC);
    root_watch = inotify_add_watch(watcher, ".", IN_CLOSE_WRITE | IN_MOVE | IN_DELETE);
  }
  watch(S("src"));
  watch(S("public"));
}
static int changed(void) {
  _Alignas(struct inotify_event) char buffer[16384];
  int some = 0;
  for (ssize_t n; (n = read(watcher, buffer, sizeof(buffer))) > 0;) {
    for (char *p = buffer; p < buffer + n;) {
      struct inotify_event *event = (void *)p;
      p += sizeof(*event) + event->len;
      // Next to src/ only these: dist/ is there too
      if (event->wd != root_watch) some = 1;
      else if (event->len && (!strcmp(event->name, "routes.config.json") || !strcmp(event->name, "site.json"))) some = 1;
    }
  }
  return some;
}
#define PAUSE -1
#else
// By looking at the dates of all files, four times a second
static const int watcher = -1;
#define PAUSE 250
static uint64_t look(void) {
  uint64_t all = (uint64_t)modified("routes.config.json") * 31 + (uint64_t)modified("site.json");
  static const char *FOLDERS[] = {"src", "public"};
  for (int f = 0; f < 2; f++) {
    List list = sorted_files(FOLDERS[f], 1);
    for (size_t i = 0; i < list.count; i++) {
      all = (all ^ hash(list.items[i])) * 1099511628211u + (uint64_t)modified(GLUE(str(FOLDERS[f]), S("/"), list.items[i]).p);
    }
    free(list.items);
  }
  return all;
}
static void watch_all(void) {}
static int changed(void) {
  static uint64_t last;
  uint64_t now = look();
  int some = last && now != last;
  last = now;
  return some;
}
#endif

static int serve(int port) {
  signal(SIGPIPE, SIG_IGN);
  int server = socket(AF_INET, SOCK_STREAM, 0), yes = 1;
  struct sockaddr_in address = {.sin_family = AF_INET, .sin_port = htons(port), .sin_addr.s_addr = htonl(INADDR_LOOPBACK)};
  socklen_t size = sizeof(address);
  setsockopt(server, SOL_SOCKET, SO_REUSEADDR, &yes, sizeof(yes));
  if (bind(server, (void *)&address, size) || listen(server, 64)) fail("port %d: %s", port, strerror(errno));
  getsockname(server, (void *)&address, &size);
  for (int i = 0; i < CONNECTIONS; i++) connections[i].fd = -1;
  watch_all();
  changed();
  build_apart();
  printf("http://localhost:%d\n", ntohs(address.sin_port));
  fflush(stdout);
  for (;;) {
    struct pollfd polls[CONNECTIONS + 2] = {{server, POLLIN, 0}, {watcher, POLLIN, 0}};
    for (int i = 0; i < CONNECTIONS; i++) polls[i + 2] = (struct pollfd){connections[i].fd, POLLIN, 0};
    int ready = poll(polls, CONNECTIONS + 2, PAUSE);
    if ((ready == 0 || polls[1].revents) && changed()) {
      // Editors write in several steps: until it is quiet for a moment
      do usleep(5000); while (changed());
      watch_all();
      build_apart();
    }
    if (polls[0].revents) {
      int fd = accept(server, NULL, NULL), i = 0;
      while (i < CONNECTIONS && connections[i].fd >= 0) i++;
      struct timeval wait = {.tv_sec = 5};
      if (fd >= 0) setsockopt(fd, SOL_SOCKET, SO_SNDTIMEO, &wait, sizeof(wait));
      if (fd >= 0 && i == CONNECTIONS) close(fd);
      else if (fd >= 0) connections[i].fd = fd, connections[i].n = connections[i].listens = 0;
    }
    for (int i = 0; i < CONNECTIONS; i++) {
      Connection *c = &connections[i];
      if (!polls[i + 2].revents || polls[i + 2].fd != c->fd || c->fd < 0) continue;
      ssize_t n = recv(c->fd, c->request + c->n, sizeof(c->request) - 1 - c->n, MSG_DONTWAIT);
      if (n <= 0 || c->listens) {
        if (n <= 0) close(c->fd), c->fd = -1;
        continue;
      }
      c->request[c->n += n] = 0;
      if (strstr(c->request, "\r\n\r\n")) answer(c);
      else if (c->n == sizeof(c->request) - 1) close(c->fd), c->fd = -1;
    }
  }
}
