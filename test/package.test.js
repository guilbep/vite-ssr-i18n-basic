import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";

test("the npm package has all of the plugin and nothing else", () => {
  const [{ files }] = JSON.parse(
    execFileSync("npm", ["pack", "--dry-run", "--json", "--ignore-scripts"], {
      encoding: "utf8",
      shell: process.platform === "win32",
    }),
  );
  const plugin = readdirSync("plugins", { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => `${entry.parentPath}/${entry.name}`.replaceAll("\\", "/"));
  assert.deepEqual(
    files.map((file) => file.path).sort(),
    [...plugin, "CHANGELOG.md", "LICENSE", "README.md", "package.json"].sort(),
  );
});
