// markdown-worker.js: parses Markdown on another core. See parseAhead() in
// markdown.js.
import { parentPort } from "node:worker_threads";
import { MarkdownRenderer } from "./markdown.js";

const renderer = new MarkdownRenderer();
parentPort.on("message", (sources) => {
  parentPort.postMessage(sources.map((source) => renderer.parse(source)));
});
