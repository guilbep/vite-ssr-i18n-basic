import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  symlinkSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { listFiles } from "../plugins/utils/files.js";

test("listFiles", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "list-files-"));
  t.after(() => rmSync(dir, { recursive: true }));
  mkdirSync(join(dir, "guide/deep.md"), { recursive: true });
  mkdirSync(join(dir, ".git"));
  for (const f of [
    "b.md",
    "a.eta",
    "guide/c.md",
    "guide/deep.md/d.md",
    "x.PNG",
    ".hidden.md",
    ".git/e.md",
    "note.txt",
  ]) {
    writeFileSync(join(dir, f), "");
  }
  symlinkSync(join(dir, "b.md"), join(dir, "link.md"));
  symlinkSync(join(dir, "gone.md"), join(dir, "dangling.md"));

  await t.test(
    "finds files at any depth, sorted, without folders or dotfiles",
    () => {
      assert.deepEqual(listFiles(dir, [".md", ".eta"]), [
        "a.eta",
        "b.md",
        "guide/c.md",
        "guide/deep.md/d.md",
        "link.md",
      ]);
    },
  );
  await t.test("matches the case of the extension unless told not to", () => {
    assert.deepEqual(listFiles(dir, [".png"]), []);
    assert.deepEqual(listFiles(dir, [".png"], { ignoreCase: true }), ["x.PNG"]);
  });
  await t.test("a missing directory has no files", () => {
    assert.deepEqual(listFiles(join(dir, "nope"), [".md"]), []);
  });
});
