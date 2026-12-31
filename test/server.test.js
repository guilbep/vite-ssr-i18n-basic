import { test } from "node:test";
import { closeSync, openSync, writeSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import assert from "node:assert/strict";
import { request } from "node:http";
import { createSite, until } from "./helpers.js";

// Bytes that are not valid UTF-8, so reading them as text would show
const BYTES = Buffer.from([0xff, 0xd8, 0x00, 0x80, 0xfe]);

// fetch() resolves ".." itself; this sends the path as it is
const rawGet = (url, path) =>
  new Promise((resolve, reject) => {
    const { hostname, port } = new URL(url);
    request({ hostname, port, path }, (res) => {
      let body = "";
      res.on("data", (chunk) => (body += chunk)).on("end", () => resolve(body));
    })
      .on("error", reject)
      .end();
  });

for (const mode of ["dev", "preview"]) {
  test(`vite ${mode}`, async (t) => {
    const site = createSite(t, "demo");
    if (mode === "preview") assert.ok((await site.build()).ok);
    const { url } = await site.serve(mode, "/en/");
    const out = mode === "dev" ? ".tmp" : "dist";
    site.write(`${out}/en/sample.pdf`, BYTES);
    site.write(`${out}/assets/sample.woff2`, BYTES);

    const expected = {
      "/": "text/html",
      "/en/?q=1": "text/html",
      "/en/about?q=1": "text/html",
      "/fr/a-propos.html": "text/html",
      "/en/site.webmanifest": "application/manifest+json",
      "/en/sample.pdf": "application/pdf",
      "/assets/sample.woff2": "font/woff2",
    };
    for (const [path, type] of Object.entries(expected)) {
      await t.test(`serves ${path} as ${type}`, async () => {
        const res = await fetch(url + path);
        assert.deepEqual([res.status, res.headers.get("content-type")], [200, type]);
        const body = Buffer.from(await res.arrayBuffer());
        if (/sample/.test(path)) assert.deepEqual(body, BYTES);
      });
    }

    await t.test("caches assets only when their name has a hash", async () => {
      const res = await fetch(`${url}/assets/sample.woff2`);
      const expected = mode === "dev" ? "no-store" : "public, max-age=31536000";
      assert.equal(res.headers.get("cache-control"), expected);
    });

    await t.test("answers an unknown URL with a 404", async () => {
      for (const path of ["/robots.txt", "/en/unknown", "/unknown"]) {
        assert.equal((await fetch(url + path, { headers: { accept: "text/html" } })).status, 404);
      }
    });

    await t.test("serves nothing from outside the output directory", async () => {
      site.write("secret.txt", "outside-output-file");
      for (const path of ["/assets/%2e%2e/%2e%2e/secret.txt", "/en/../../secret.txt"]) {
        assert.doesNotMatch(await rawGet(url, path), /outside-output-file/);
      }
    });
  });
}

test("the dev server rebuilds when a source changes", async (t) => {
  const site = createSite(t, "single-locale");
  const { url, log } = await site.serve("dev", "/de/");
  // Pages are rendered when they are asked for
  const page = (path, text) => async () => {
    const res = await fetch(`${url}/de/${path}`);
    return res.ok && (await res.text()).includes(text);
  };
  const gone = (path) => async () => (await fetch(`${url}/de/${path}`)).status === 404;

  assert.equal((await fetch(`${url}/`)).status, 404); // no page at /, no 500
  assert.ok(site.exists(".tmp/de/index.html"), "the page serve() asked for");
  assert.ok(!site.exists(".tmp/de/guide.html"), "a page nobody asked for");

  // The watcher may still be on its first scan: repeat the first edit
  await until("the watcher", () => {
    site.write("src/pages/index.eta", `<h1>Edited</h1><!-- ${Date.now()} -->`);
    return page("", "Edited")();
  });

  site.edit("src/partials/footer.eta", "fixture", "edited partial");
  await until("a partial", page("guide", "edited partial"));
  site.edit("src/data/de.json", "Hallo", "Servus");
  await until("locale data", page("more", "Servus"));
  const slow = openSync(site.path("src/data/de.json"), "w");
  await sleep(20); // the watcher sees an empty file first
  writeSync(slow, '{ "greeting": "Moin" }');
  closeSync(slow);
  await until("a file written slowly", page("more", "Moin"));
  site.write("src/pages/img/dot.svg", "<svg><!-- edited --></svg>");
  await until("a page image", page("img/dot.svg", "edited"));
  site.write("src/assets/css/new.css", "body { color: red }");
  await until("a new stylesheet", () => site.exists(".tmp/assets/styles/new.css"));
  site.write("src/pages/added.md", "# Added");
  await until("a new page", page("added", "Added"));
  // The rebuild for the stylesheet may have picked the page up already. A file
  // deleted before the watcher has seen it exist is not reported as deleted.
  await until("its event", () => /File added: .*added\.md/.test(log()));
  site.remove("src/pages/added.md");
  await until("a deleted page", gone("added.html"));
  site.edit("routes.config.json", '"path": "/"', '"path": "/start"');
  await until("a new route", page("start", "Edited"));
  await until("its old path", gone(""));
});

test("an edit to CSS replaces the stylesheet and keeps the page", async (t) => {
  const site = createSite(t, "single-locale");
  site.write("src/assets/css/base.css", "body { margin: 0 }");
  site.write("src/assets/css/page.css", '@import "./base.css";\nbody { color: red }');
  site.write("src/assets/css/other.css", "a { color: red }");
  site.write("src/assets/css/inline.css", "b { color: red }");
  site.write(
    "src/pages/inline.eta",
    "<style><%~ inline_asset('/assets/styles/inline.css') %></style>",
  );
  site.edit(
    "routes.config.json",
    '"routes": [',
    '"routes": [{ "key": "inline", "path": "/inline", "title": "Inline" },',
  );
  const { url } = await site.serve("dev", "/de/inline");

  // What the browser is told, without a browser
  const client = await (await fetch(`${url}/@vite/client`)).text();
  const token = /wsToken = "([^"]*)"/.exec(client)?.[1] ?? "";
  const socket = new WebSocket(`${url.replace("http", "ws")}/?token=${token}`, "vite-hmr");
  t.after(() => socket.close());
  const messages = [];
  socket.addEventListener("message", ({ data }) => messages.push(JSON.parse(data)));
  await until("the socket", () => messages.some((m) => m.type === "connected"));
  const told = async (what, match) => {
    await until(what, () => messages.some(match));
    return messages.splice(0);
  };
  const isReload = (m) => m.type === "full-reload";
  const isUpdate = (m) => m.type === "custom" && m.event === "multi-locale:update";
  const swaps = (path) => (m) =>
    m.type === "update" && m.updates.some((u) => u.type === "css-update" && u.path === path);

  // The watcher may still be on its first scan: repeat the first edit
  let n = 0;
  await until("the watcher", () => {
    site.write("src/assets/css/other.css", `a { order: ${n++} }`);
    return messages.some(swaps("/assets/styles/other.css"));
  });
  await sleep(200);
  messages.length = 0;

  site.write("src/assets/css/base.css", "body { margin: 1px }");
  const imported = await told("an imported file", swaps("/assets/styles/page.css"));
  assert.ok(!imported.some(isReload), "no reload");
  assert.ok(!imported.some(swaps("/assets/styles/other.css")), "only what changed");
  assert.match(await (await fetch(`${url}/assets/styles/page.css`)).text(), /1px/);

  site.write("src/assets/css/inline.css", "b { color: blue }");
  await told("an update for inline CSS", isUpdate);
  assert.match(await (await fetch(`${url}/de/inline`)).text(), /blue/);

  site.write("src/pages/inline.eta", "<p>no longer inline</p>");
  await told("the new page", isUpdate);
  await fetch(`${url}/de/inline`);
  site.write("src/assets/css/inline.css", "b { color: green }");
  await told("a swap once it is not inline", swaps("/assets/styles/inline.css"));
});

test("the dev server shows errors in the browser, until they are fixed", async (t) => {
  const site = createSite(t, "single-locale");
  const { url } = await site.serve("dev", "/de/");
  const get = async (path) => {
    const res = await fetch(url + path);
    return `${res.status} ${await res.text()}`;
  };
  const shows = (path, pattern) => async () => pattern.test(await get(path));
  assert.match(await get("/de/"), /^200 [^]*src="\/@multi-locale\/client"/);
  assert.match(await get("/@multi-locale/client"), /^200 [^]*multi-locale:update/);

  // The watcher may still be on its first scan: repeat the first edit
  await until("the watcher", () => {
    site.write("src/pages/index.eta", `<%= missing.value %><!-- ${Date.now()} -->`);
    return shows("/de/", /^500 [^]*missing is not defined/)();
  });
  assert.match(await get("/de/guide"), /^200 /, "the other pages work");
  site.write("src/pages/index.eta", "<p>fixed</p>");
  await until("the fixed page", shows("/de/", /^200 [^]*fixed/));

  const data = site.read("src/data/de.json");
  site.write("src/data/de.json", '{ "greeting": ');
  await until("invalid data", shows("/de/", /^500 [^]*de\.json is not valid JSON/));
  site.write("src/data/de.json", data);
  await until("the fixed data", shows("/de/", /^200 /));
});
