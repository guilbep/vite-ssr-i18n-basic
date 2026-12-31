import { test } from "node:test";
import assert from "node:assert/strict";
import { minifyHtml } from "../plugins/utils/minify-html.js";

const cases = {
  "collapses whitespace between and inside text": [
    "<p>\n  a \t b\n</p>\n\n<p>c</p>\n",
    "<p> a b </p> <p>c</p>",
  ],
  "keeps non-breaking spaces": [
    "<p>a\u00a0\u00a0b</p>",
    "<p>a\u00a0\u00a0b</p>",
  ],
  "removes comments, leaving one space": ["a <!-- x > y --> b", "a b"],
  "joins nothing that had no space": ["a<!-- x -->b", "ab"],
  "keeps conditional and ! comments": [
    "<!--[if IE]> x <![endif]--><!--! license -->",
    "<!--[if IE]> x <![endif]--><!--! license -->",
  ],
  "ends a comment where browsers do": [
    "<!--><b>x</b><!-- --!><i>y</i>",
    "<b>x</b><i>y</i>",
  ],
  "copies attribute values": [
    "<a title=\"a  > b\"  alt='<!-- c -->'>d</a>",
    "<a title=\"a  > b\"  alt='<!-- c -->'>d</a>",
  ],
  "a quote without = does not open a value": [
    "<p title=it's>a  b</p>  <p title='x'>",
    "<p title=it's>a b</p> <p title='x'>",
  ],
  "keeps the doctype": ["<!DOCTYPE html>\n<html>", "<!DOCTYPE html> <html>"],
  "a lone < is text": ["1 < 2  <  3", "1 < 2 < 3"],
  "copies an unterminated comment": ["a  <!-- b  c", "a <!-- b  c"],
  "copies an unterminated script": ["<script>a  <b>", "<script>a  <b>"],
  "a longer tag name does not close an element": [
    "<pre>a  </prefix>  b</pre>  c",
    "<pre>a  </prefix>  b</pre> c",
  ],
};
for (const [name, [input, expected]] of Object.entries(cases)) {
  test(name, () => assert.equal(minifyHtml(input), expected));
}

for (const tag of ["script", "style", "pre", "textarea", "title", "noscript"]) {
  test(`copies the content of <${tag}>`, () => {
    const html = `<${tag} id="x">\n  a  "</b>" <!-- c -->\n  // d\n</${tag.toUpperCase()}>`;
    assert.equal(minifyHtml(html), html);
  });
}

test("takes linear time, on malformed input too", () => {
  const time = (html) => {
    const start = performance.now();
    minifyHtml(html);
    return performance.now() - start;
  };
  const inputs = [
    "<!--",
    "<a ",
    '<a b="',
    "<script>",
    "<",
    "<!",
    "</",
    "<p> ",
    "a <!-- b --> ",
    "<pre>x</pre>\n",
  ];
  for (const s of inputs) {
    const small = time(s.repeat(20_000));
    const large = time(s.repeat(200_000));
    // 10 times the input: quadratic would be 100 times as long. The floor
    // keeps timer noise on very short runs out of it.
    assert.ok(
      large < 40 * Math.max(small, 10),
      `${JSON.stringify(s)}: ${small} ms, then ${large} ms`,
    );
  }
});
