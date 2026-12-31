import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { minifyCss, minifyJs } from "../plugins/utils/minify-assets.js";

const run = (code) => {
  const context = {};
  vm.runInNewContext(code, context);
  return context;
};

test("minifyJs keeps the script working", async () => {
  const code = `
    // a comment
    var url = "https://example.com/api" // not a comment inside the string
    var a = 1
    var b = \`two
  lines\`
    function sum(first, second) { return first + second }
    var c = sum(a, 2)
  `;
  const out = await minifyJs(code);
  assert.ok(out.length < code.length);
  assert.ok(!out.includes("a comment"));
  const { url, b, c, sum } = run(out);
  assert.deepEqual([url, b, c], ["https://example.com/api", "two\n  lines", 3]);
  assert.equal(sum(1, 1), 2);
});

test("minifyJs leaves top-level names for other scripts", async () => {
  const out = await minifyJs("let count = 1\nfunction read() { return count }");
  assert.equal(run(`${out}\n;count = 5; var got = read()`).got, 5);
});

test("minifyJs accepts modules and rejects invalid code", async () => {
  assert.match(
    await minifyJs('import x from "y"; export const z = x'),
    /import.*export/s,
  );
  await assert.rejects(minifyJs("const = 1"));
});

test("minifyCss", () => {
  const cases = [
    ["a , b {\n  color : red;\n}\n", "a ,b {color :red}"],
    ["/* don't */ a { b: c; } /* it's */", "a {b:c}"],
    [
      'a::after { content: "a;  }  /* x */"; }',
      'a::after {content:"a;  }  /* x */"}',
    ],
    [
      "a { background: url(data:image/svg+xml;utf8,a: b); }",
      "a {background:url(data:image/svg+xml;utf8,a: b)}",
    ],
    [
      "@media (min-width: 1px) and (max-width: 2px) { a :hover { width: calc(1px + 2px) } }",
      "@media (min-width:1px) and (max-width:2px) {a :hover {width:calc(1px + 2px) } }",
    ],
  ];
  for (const [input, expected] of cases)
    assert.equal(minifyCss(input), expected);
});
