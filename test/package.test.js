import { test } from "node:test";
import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import { readdirSync } from "node:fs";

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
