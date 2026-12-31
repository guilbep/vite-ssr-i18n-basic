// dev-client.js: runs in the browser during development. After an edit, each
// tab asks for its page again: when it is the same, nothing happens; when it
// can be changed in place, scroll position, form input and open menus stay;
// otherwise the page reloads.
import { createHotContext } from "/@vite/client";

const parse = (html) => new DOMParser().parseFromString(html, "text/html");

class NeedsReload extends Error {}

// Scripts that run, not data such as JSON-LD
const scripts = (doc) =>
  [...doc.scripts].filter(
    ({ type, src }) =>
      /^(|module|importmap|(text|application)\/(java|ecma)script)$/i.test(type) &&
      !/\/@(vite|multi-locale)\/client$/.test(src),
  );

// Make in `live` the changes that lead from `before` to `after`. What they have
// in common is not touched, whatever the page's scripts did to it.
function patch(live, before, after, hasScripts) {
  if (before.isEqualNode(after)) return;
  if (live?.nodeType !== before.nodeType || live.nodeName !== before.nodeName) {
    throw new NeedsReload("a script changed the page here");
  }
  if (before.nodeType !== Node.ELEMENT_NODE) {
    live.nodeValue = after.nodeValue;
    return;
  }
  for (const { name } of before.attributes) {
    if (!after.hasAttribute(name)) live.removeAttribute(name);
  }
  for (const { name, value } of after.attributes) {
    if (before.getAttribute(name) !== value) live.setAttribute(name, value);
  }

  // Skip the children that are the same at the start and at the end
  const old = [...before.childNodes];
  const now = [...after.childNodes];
  // There may be more in the page: browser extensions add elements at the end
  const current = [...live.childNodes].slice(0, old.length);
  if (current.length < old.length) throw new NeedsReload("a script removed elements here");
  let start = 0;
  while (start < old.length && start < now.length && old[start].isEqualNode(now[start])) start++;
  let end = 0;
  while (
    end < old.length - start &&
    end < now.length - start &&
    old[old.length - 1 - end].isEqualNode(now[now.length - 1 - end])
  ) {
    end++;
  }
  const oldPart = old.slice(start, old.length - end);
  const newPart = now.slice(start, now.length - end);
  const livePart = current.slice(start, old.length - end);
  if (
    oldPart.length === newPart.length &&
    oldPart.every((node, i) => node.nodeName === newPart[i].nodeName)
  ) {
    oldPart.forEach((node, i) => patch(livePart[i], node, newPart[i], hasScripts));
    return;
  }

  // Elements come or go. A script may have to know about the new ones.
  if (hasScripts) throw new NeedsReload("elements were added or removed");
  if (livePart.some((node, i) => !node.isEqualNode(oldPart[i]))) {
    throw new NeedsReload("the page is not as it was sent");
  }
  const next = live.childNodes[start + livePart.length] ?? null;
  for (const node of livePart) node.remove();
  for (const node of newPart) live.insertBefore(document.importNode(node, true), next);
}

const load = async () => {
  const response = await fetch(location.href, { headers: { accept: "text/html" } });
  if (!response.ok) throw new NeedsReload("the page has an error");
  return response.text();
};

// The page as it was sent: scripts may have changed the document since
let current = load().catch(() => null);

async function update() {
  const before = await current;
  const html = await load();
  if (html === before) return;
  if (before === null) throw new NeedsReload("nothing to compare with");
  const [old, now] = [parse(before), parse(html)];
  const running = scripts(old);
  if (
    running.map((s) => s.outerHTML).join() !==
    scripts(now)
      .map((s) => s.outerHTML)
      .join()
  ) {
    throw new NeedsReload("scripts changed");
  }
  patch(document.documentElement, old.documentElement, now.documentElement, running.length > 0);
  current = Promise.resolve(html);
}

// One at a time: an edit can come while the previous one is being applied
let updates = Promise.resolve();
createHotContext("/@multi-locale/client").on("multi-locale:update", () => {
  updates = updates.then(update).catch((error) => {
    console.debug(`[multi-locale] reload: ${error.message}`);
    location.reload();
  });
});
