import { test } from "node:test";
import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import { copyFileSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("the npm package has all of the plugin and nothing else", () => {
  const [{ files }] = JSON.parse(
    execSync("npm pack --dry-run --json --ignore-scripts", { encoding: "utf8" }),
  );
  const plugin = ["plugins", "create"]
    .flatMap((dir) => readdirSync(dir, { recursive: true, withFileTypes: true }))
    .filter((entry) => entry.isFile())
    .map((entry) => `${entry.parentPath}/${entry.name}`.replaceAll("\\", "/"));
  assert.deepEqual(
    files.map((file) => file.path).sort(),
    [...plugin, "CHANGELOG.md", "LICENSE", "README.md", "package.json"].sort(),
  );
});

// npm corrects package.json when it publishes, with a warning only: 3.5.0 lost
// its command that way. `npm pkg fix` makes the same corrections.
test("npm publishes package.json as it is", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "package-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const copy = join(dir, "package.json");
  copyFileSync("package.json", copy);
  execSync("npm pkg fix", { cwd: dir, stdio: "ignore" });
  const read = (file) => JSON.parse(readFileSync(file, "utf8"));
  assert.deepEqual(read(copy), read("package.json"));
  for (const file of Object.values(read(copy).bin)) assert.ok(existsSync(file), file);
});
