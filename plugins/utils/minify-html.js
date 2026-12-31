// Minifies HTML by removing comments and collapsing whitespace, and nothing
// else. Everything whose meaning depends on its exact text is copied as is:
// attribute values, and the content of scripts, styles, <pre>, …
//
// It is not a parser: it goes through the text once, from one token to the
// next, and a token that is never closed runs to the end of the input. So
// malformed HTML is copied, never cut, and the time taken is linear.
//
// Most of a page stays as it is, so nothing is copied until something has to
// go: `from` is where the part that is still to be copied starts.

const COMMENT = /<!--(?:-?>|[\s\S]*?(?:--!?>|$))/y;
const OTHER_MARKUP = /<[!?/][^>]*(?:>|$)/y; // doctype, </>, <?…>

const LT = 60;
const GT = 62;
const SLASH = 47;
const EQUALS = 61;
const DOUBLE_QUOTE = 34;
const SINGLE_QUOTE = 39;
const SPACE = 32;

const isLetter = (code) => (code | 32) >= 97 && (code | 32) <= 122;
// HTML's own whitespace: \s would also collapse non-breaking spaces.
const isSpace = (code) => code === SPACE || code === 10 || code === 9 || code === 13 || code === 12;

const endsName = (code) =>
  code === GT ||
  code === SLASH ||
  code === SPACE ||
  (code >= 9 && code <= 13) ||
  (code > 127 && /\s/.test(String.fromCharCode(code)));

const endOf = (pattern, html, pos) => {
  pattern.lastIndex = pos;
  return pattern.test(html) ? pattern.lastIndex : -1;
};

// Where the tag ends whose name ends at `pos`. A quote only opens a value
// after "=": <p title=it's> is a complete tag.
function endOfTag(html, pos) {
  let afterEquals = false;
  for (; pos < html.length; pos++) {
    const code = html.charCodeAt(pos);
    if (code === GT) return pos + 1;
    if (afterEquals && (code === DOUBLE_QUOTE || code === SINGLE_QUOTE)) {
      pos = html.indexOf(html[pos], pos + 1);
      if (pos === -1) break;
      afterEquals = false;
    } else if (code === EQUALS) {
      afterEquals = true;
    } else if (!isSpace(code)) {
      afterEquals = false;
    }
  }
  return html.length;
}

const VERBATIM_ELEMENTS = new Set([
  "script",
  "style",
  "pre",
  "textarea",
  "title",
  "iframe",
  "noscript",
  "noembed",
  "noframes",
  "xmp",
  "plaintext",
]);

const VERBATIM_END = new Map(
  [...VERBATIM_ELEMENTS].map((name) => [name, new RegExp(`</${name}(?=[\\s/>])|$`, "gi")]),
);

export function minifyHtml(html) {
  let out = "";
  let from = 0;
  let pos = 0;
  let endsWithSpace = false; // the output so far

  // Leave out what is between `start` and `end`
  const skip = (start, end) => {
    out += html.slice(from, start);
    from = end;
  };

  while (pos < html.length) {
    const code = html.charCodeAt(pos);
    if (isSpace(code)) {
      const start = pos++;
      while (isSpace(html.charCodeAt(pos))) pos++;
      if (endsWithSpace) {
        // One space is enough on both sides of a removed comment
        skip(start, pos);
      } else if (code === SPACE) {
        if (pos > start + 1) skip(start + 1, pos);
      } else {
        skip(start, pos);
        out += " ";
      }
      endsWithSpace = true;
      continue;
    }
    const start = pos++;
    if (code !== LT) {
      // On to the next space or tag. NaN, at the end, stops it too
      let text = html.charCodeAt(pos);
      while (text > LT || (text > SPACE && text !== LT)) text = html.charCodeAt(++pos);
      endsWithSpace = false;
      continue;
    }

    const next = html.charCodeAt(pos);
    const closes = next === SLASH;
    if (isLetter(closes ? html.charCodeAt(pos + 1) : next)) {
      const nameStart = closes ? pos + 1 : pos;
      let nameEnd = nameStart + 1;
      while (nameEnd < html.length && !endsName(html.charCodeAt(nameEnd))) nameEnd++;
      pos = endOfTag(html, nameEnd);
      endsWithSpace = false;
      if (closes) continue;
      const end = VERBATIM_END.get(html.slice(nameStart, nameEnd).toLowerCase());
      if (end) {
        end.lastIndex = pos;
        pos = end.exec(html).index;
      }
      continue;
    }
    const commentEnd = html.startsWith("<!--", start) ? endOf(COMMENT, html, start) : -1;
    if (commentEnd !== -1) {
      // Kept: <!--[if …]> and <!--! license -->, and one that never ends
      const kept =
        /^(?:\[if|!)/i.test(html.slice(start + 4, start + 7)) || html[commentEnd - 1] !== ">";
      pos = commentEnd;
      if (kept) endsWithSpace = false;
      else skip(start, pos);
      continue;
    }
    // Otherwise a "<" that opens nothing: it is text
    endsWithSpace = false;
    const otherEnd = endOf(OTHER_MARKUP, html, start);
    if (otherEnd !== -1) pos = otherEnd;
  }
  return (out + html.slice(from)).trim();
}
