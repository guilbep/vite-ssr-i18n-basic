// Writes letters.h: what JavaScript takes for a letter or a number, and its
// lower case, from the version of Unicode of this Node.
import { writeFileSync } from "node:fs";
const ranges = [];
const lower = [];
for (let code = 0x80; code < 0x110000; code++) {
  if (code >= 0xd800 && code < 0xe000) continue;
  const text = String.fromCodePoint(code);
  if (/[\p{L}\p{N}]/u.test(text)) {
    if (ranges.at(-1)?.[1] === code - 1) ranges.at(-1)[1] = code;
    else ranges.push([code, code]);
  }
  const small = [...text.toLowerCase()];
  if (small[0] !== text) lower.push([code, small[0].codePointAt(0)]);
}
const list = (pairs) =>
  pairs.map((pair) => `{${pair.map((n) => `0x${n.toString(16)}`)}}`).join(",");
writeFileSync(
  new URL("letters.h", import.meta.url),
  `// Made by letters.mjs, from Unicode ${process.versions.unicode}
static const unsigned LETTERS[][2] = {${list(ranges)}};
static const unsigned LOWER[][2] = {${list(lower)}};
`,
);
