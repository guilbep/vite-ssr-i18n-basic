// Minifies HTML by removing comments and collapsing whitespace, and nothing
// else. Everything whose meaning depends on its exact text is copied as is:
// attribute values, and the content of scripts, styles, <pre>, …
//
// It is not a parser: each pattern below matches one token at the current
// position and, when a token is never closed, runs to the end of the input.
// So malformed HTML is copied, never cut, and the time taken is linear.

const COMMENT = /<!--(?:-?>|[\s\S]*?(?:--!?>|$))/y;
// A quote only opens a value after "=": <p title=it's> is a complete tag.
const TAG = /<\/?([a-z][^\s/>]*)(?:=[ \t\n\f\r]*(?:"[^"]*(?:"|$)|'[^']*(?:'|$))|[^>])*(?:>|$)/iy;
const OTHER_MARKUP = /<[!?/][^>]*(?:>|$)/y; // doctype, </>, <?…>
// HTML's own whitespace: \s would also collapse non-breaking spaces.
const WHITESPACE = /[ \t\n\f\r]+/g;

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

export function minifyHtml(html) {
  const out = [];
  let pos = 0;
  let endsWithSpace = false;

  const emit = (chunk) => {
    if (!chunk) return;
    out.push(chunk);
    endsWithSpace = chunk.endsWith(" ");
  };

  const take = (pattern) => {
    pattern.lastIndex = pos;
    const match = pattern.exec(html);
    if (match) pos = pattern.lastIndex;
    return match;
  };

  const takeText = () => {
    const next = html.indexOf("<", pos + 1);
    const end = next === -1 ? html.length : next;
    const text = html.slice(pos, end).replace(WHITESPACE, " ");
    pos = end;
    // One space is enough on both sides of a removed comment
    emit(endsWithSpace && text[0] === " " ? text.slice(1) : text);
  };

  while (pos < html.length) {
    let match;
    if (html[pos] !== "<") {
      takeText();
    } else if ((match = take(TAG))) {
      emit(match[0]);
      const name = match[1].toLowerCase();
      if (match[0][1] !== "/" && VERBATIM_ELEMENTS.has(name)) {
        const end = new RegExp(`</${name}(?=[\\s/>])|$`, "gi");
        end.lastIndex = pos;
        const { index } = end.exec(html);
        emit(html.slice(pos, index));
        pos = index;
      }
    } else if ((match = take(COMMENT))) {
      // Kept: <!--[if …]> and <!--! license -->, and one that never ends
      const comment = match[0];
      if (/^<!--(?:\[if|!)/i.test(comment) || !comment.endsWith(">")) {
        emit(comment);
      }
    } else if ((match = take(OTHER_MARKUP))) {
      emit(match[0]);
    } else {
      takeText(); // a "<" that opens nothing
    }
  }
  return out.join("").trim();
}
