// node native/minify-check.mjs <program> [count]: random HTML and CSS, minified
// natively and by the plugin, has to be the same. (Without the spaces that only
// Unicode has: JavaScript's \s drops those too, HTML and CSS see text in them.)
import { spawnSync } from "node:child_process";
import { minifyCss } from "../plugins/utils/minify-assets.js";
import { minifyHtml } from "../plugins/utils/minify-html.js";

const [program, count = 100000] = process.argv.slice(2);
const PARTS = {
  html: `< > / = " ' - ! ? a b x é \n \t   <p> </p> <pre> </pre> <PRE </Pre <b\n> </b > <!-- --> <!--> <!---> <!--! <!--[if --!> <script> </script> <style </style/ <title> </title> <textarea> </textarea> <a\u00a0b= <a\u00a0href="x\u00a0>\u00a0"\u00a0> <br/> &amp; <!doctype\u00a0html> \r\n \f \v <noscript> </noscript> <i\u00a0c='>'> == \u00a0`,
  css: `a b { } ; : , /* */ /*x*/ " ' \\ \\" url( url(a\u00a0b) url("x\u00a0;\u00a0y") ) \n \t   é #fff 1px + > ~ calc( @media ( ) and /**/ ;} \r\n \f :: !important . -- content:"\u00a0a;\u00a0" URL( }}`,
};
let failed = 0;
for (const [kind, js] of [
  ["html", minifyHtml],
  ["css", minifyCss],
]) {
  const parts = PARTS[kind]
    .split(" ")
    .map((part) => (part === "" ? " " : part.replaceAll("\u00a0", " ")))
    .concat(" ", " ");
  const texts = Array.from({ length: Number(count) }, () =>
    Array.from(
      { length: 1 + Math.random() * 24 },
      () => parts[Math.floor(Math.random() * parts.length)],
    ).join(""),
  );
  const { stdout, stderr, status } = spawnSync(program, [kind], {
    input: texts.map((text) => `${text}\0`).join(""),
    maxBuffer: 1e9,
    env: { ...process.env, ASAN_OPTIONS: "detect_leaks=0" },
  });
  if (status) throw new Error(stderr.toString());
  const results = stdout.toString().split("\0");
  const different = texts
    .filter((text, i) => js(text) !== results[i])
    .sort((a, b) => a.length - b.length);
  console.log(`${kind}: ${texts.length} texts, ${different.length} different`);
  for (const text of different.slice(0, 6)) {
    console.log(
      `  ${JSON.stringify(text)}\n    plugin ${JSON.stringify(js(text))}\n    native ${JSON.stringify(results[texts.indexOf(text)])}`,
    );
  }
  failed += different.length;
}
process.exit(failed ? 1 : 0);
