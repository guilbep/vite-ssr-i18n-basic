import { test } from "node:test";
import assert from "node:assert/strict";
import {
  getLocalizedUrl,
  makeTranslator,
  parsePageFile,
  rewriteLinksWithRoutes,
} from "../plugins/utils/locale-utils.js";

const config = {
  basePath: { en: "/en", "pt-BR": "/pt-BR" },
  routes: [
    { key: "index", path: "/" },
    { key: "about", path: { en: "/about", "pt-BR": "/sobre" } },
    { key: "guide/setup", path: "/guide/setup" },
  ],
};
const locales = ["en", "pt-BR"];

test("parsePageFile", () => {
  assert.deepEqual(parsePageFile("about.pt-BR.eta", locales), {
    key: "about",
    locale: "pt-BR",
  });
  assert.deepEqual(parsePageFile("a/about.md", locales), {
    key: "a/about",
    locale: null,
  });
  assert.deepEqual(parsePageFile("about.fr.md", locales), {
    key: "about.fr",
    locale: null,
  });
});

test("getLocalizedUrl", () => {
  const url = (from) => getLocalizedUrl(from, "pt-BR", locales, config);
  assert.equal(url("about"), "/pt-BR/sobre");
  assert.equal(url("/en/about"), "/pt-BR/sobre");
  assert.equal(url("/en/about.html"), "/pt-BR/sobre");
  assert.equal(url("/en/"), "/pt-BR/");
  assert.equal(url("/en/other/page"), "/pt-BR/other/page");
  assert.equal(getLocalizedUrl("/pt-BR/x", "en", locales, config), "/en/x");
});

test("makeTranslator", () => {
  const data = { en: { a: { b: "Hi {{name}}" } }, "pt-BR": {} };
  const t = makeTranslator(data, "pt-BR", "en");
  assert.equal(t("a.b", { name: "Ana" }), "Hi Ana");
  assert.equal(t("a.missing"), "a.missing");
});

test("rewriteLinksWithRoutes", () => {
  const rewrite = (attribute, link, mode = "safety-net") =>
    rewriteLinksWithRoutes(
      `<a ${attribute}="${link}">`,
      "pt-BR",
      config,
      mode,
      "guide/intro",
      (path) => path === "/logo.png",
    ).slice(`<a ${attribute}="`.length, -2);

  const hrefs = {
    about: "/pt-BR/sobre",
    "/about.html": "/pt-BR/sobre",
    "setup.html": "/pt-BR/guide/setup",
    "../x.pdf?v=1#p": "/pt-BR/x.pdf?v=1#p",
    "/other": "/pt-BR/other",
    "/en/about": "/en/about",
    "/logo.png?v=2": "/logo.png?v=2",
    "/assets/a.css": "/assets/a.css",
    "https://example.com/": "https://example.com/",
    "//cdn.example.com/a": "//cdn.example.com/a",
    "mailto:a@example.com": "mailto:a@example.com",
    "#top": "#top",
    "": "",
  };
  for (const [from, to] of Object.entries(hrefs))
    assert.equal(rewrite("href", from), to);
  assert.equal(rewrite("src", "img/a.png"), "/pt-BR/guide/img/a.png");
  assert.equal(rewrite("src", "img/a.png", "off"), "img/a.png");
});
