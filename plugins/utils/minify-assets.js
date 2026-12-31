// JavaScript goes through the minifier Vite itself uses: Oxc since Vite 8,
// esbuild before. Whitespace, comments and local names only: these files are
// plain scripts, so another one may use or reassign their top-level names.
export async function minifyJs(code, file = "script.js") {
  // Only a site with scripts needs it, and it takes ~0.1 s to load
  const vite = await import("vite");
  if (vite.minify) {
    const result = await vite.minify(file, code, {
      compress: false,
      mangle: { toplevel: false },
    });
    if (result.errors.length) throw new Error(result.errors[0].message);
    return result.code.trim();
  }
  const result = await vite.transformWithEsbuild(code, file, {
    minifyWhitespace: true,
    minifyIdentifiers: true,
    sourcemap: false,
  });
  return result.code.trim();
}

const COMMENT_OR_VERBATIM =
  /\/\*[\s\S]*?(?:\*\/|$)|("(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|url\(\s*[^"'\s][^)]*\))/gi;

// Removes comments and spare whitespace; strings and url() are left alone.
export function minifyCss(css) {
  const collapse = (part) =>
    part
      .replace(/\s+/g, " ")
      .replace(/;?\s*}\s*/g, "}")
      .replace(/\s*{\s*/g, "{")
      .replace(/([;,:])\s+/g, "$1");
  const kept = [];
  return collapse(
    css.replace(COMMENT_OR_VERBATIM, (_, verbatim) =>
      // A private-use character stands in for the text while collapsing
      verbatim ? `\uE000${kept.push(verbatim) - 1}\uE001` : "",
    ),
  )
    .replace(/\uE000(\d+)\uE001/g, (_, index) => kept[index])
    .trim();
}
