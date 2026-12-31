import { spawn } from "node:child_process";
import { once } from "node:events";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const VITE = join(ROOT, "node_modules/vite/bin/vite.js");
const OURS = join(ROOT, "create/index.js");

const freePort = async () => {
  const server = createServer().listen(0);
  await once(server, "listening");
  const { port } = server.address();
  server.close();
  return port;
};

// A throwaway copy of the demo or of a fixture, so that tests can edit it and
// run at the same time. It sits as deep as test/fixtures/<name>, which keeps
// the fixture's import of the plugin working.
export function createSite(t, name) {
  mkdirSync(join(ROOT, "test/tmp"), { recursive: true });
  const dir = mkdtempSync(join(ROOT, "test/tmp", `${name}-`));
  if (name === "demo") {
    for (const f of ["src", "routes.config.json", "vite.config.js"]) {
      cpSync(join(ROOT, f), join(dir, f), { recursive: true });
    }
  } else {
    cpSync(join(ROOT, "test/fixtures", name), dir, {
      recursive: true,
      filter: (src) => !/[\\/](dist|\.tmp)$/.test(src),
    });
  }

  let running = null;
  const site = {
    path: (file) => join(dir, file),
    exists: (file) => existsSync(join(dir, file)),
    read: (file) => readFileSync(join(dir, file), "utf8"),
    write(file, content) {
      mkdirSync(dirname(join(dir, file)), { recursive: true });
      writeFileSync(join(dir, file), content);
    },
    edit(file, from, to) {
      const content = site.read(file);
      if (!content.includes(from)) throw new Error(`${file} has no ${from}`);
      site.write(file, content.replace(from, to));
    },
    remove: (file) => rmSync(join(dir, file)),

    // Runs `vite build`, or our own build; resolves to { ok, log } without throwing
    async build({ vite = true } = {}) {
      const child = start(["build"], vite ? VITE : OURS);
      const [code] = await once(child.process, "close");
      return { ok: code === 0, log: child.log() };
    },

    // Starts `vite dev` or `vite preview` and waits until `readyPath` answers
    async serve(mode, readyPath) {
      const port = await freePort();
      const child = start([mode, "--port", String(port), "--strictPort"]);
      running = child.process;
      const url = `http://localhost:${port}`;
      await until(`${mode} server to start`, async () => {
        if (child.process.exitCode !== null) throw new Error(child.log());
        return (await fetch(url + readyPath).catch(() => null))?.ok;
      });
      return { url, log: child.log, stop };
    },
  };

  function start(args, bin = VITE) {
    let log = "";
    const process = spawn(globalThis.process.execPath, [bin, ...args], {
      cwd: dir,
    });
    process.stdout.on("data", (chunk) => (log += chunk));
    process.stderr.on("data", (chunk) => (log += chunk));
    return { process, log: () => log };
  }

  async function stop() {
    if (!running || running.exitCode !== null || running.signalCode) return;
    const closed = once(running, "close");
    running.kill();
    await closed;
  }

  // The demo's config imports the plugin from its own folder
  if (name === "demo") {
    site.edit("vite.config.js", "./plugins/", "../../../plugins/");
  }
  t.after(async () => {
    await stop();
    rmSync(dir, { recursive: true, force: true });
  });
  return site;
}

export async function until(what, condition, timeout = 15_000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await condition()) return;
    await sleep(100);
  }
  throw new Error(`Timed out waiting for ${what}`);
}
