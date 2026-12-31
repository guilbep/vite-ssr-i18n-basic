// Writes the results of compare.js, taken from the RESULTS variable, to a
// folder: results.svg for the README, README.md, and a line in history.jsonl.
//
//   RESULTS="$(cat results.json)" node bench/render.js <folder>
import { appendFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const COLUMNS = { first: "First build", again: "Nothing changed", edit: "One page edited" };

const [folder] = process.argv.slice(2);
if (!folder) throw new Error("usage: node bench/render.js <folder>");
const results = JSON.parse(process.env.RESULTS);

// They come from a job that ran other people's code: take only what is expected
const text = (value) =>
  String(value)
    .replace(/[^\w .,()@×/-]/g, "")
    .slice(0, 80);
const date = new Date(results.date).toISOString().slice(0, 10);
const pages = Number(results.pages);
const machine = `${Number(results.cores)} × ${text(results.cpu)}, Node ${text(results.node)}`;
const rows = results.tools.map((tool) => ({
  name: text(tool.name),
  version: text(tool.version),
  ours: tool.ours === true,
  times: Object.keys(COLUMNS).map((column) =>
    Number.isFinite(tool[column]) ? tool[column] : undefined,
  ),
}));
if (rows.length === 0 || !Number.isInteger(pages)) throw new Error("no results");

const best = Object.keys(COLUMNS).map((_, i) =>
  Math.min(...rows.map((row) => row.times[i] ?? Infinity)),
);
const seconds = (time) => (time === undefined ? "failed" : time.toFixed(2));

const ROW = 30;
const TOP = 74;
const X = [440, 580, 720];
const height = TOP + rows.length * ROW + 34;
const line = (row, i) => {
  const y = TOP + i * ROW;
  const cells = row.times.map(
    (time, c) =>
      `<text x="${X[c]}" y="${y + 20}" class="end${time === best[c] ? " best" : ""}">${seconds(time)}</text>`,
  );
  return `<rect x="0" y="${y}" width="740" height="${ROW}" class="${row.ours ? "ours" : "row"}"/>
<text x="16" y="${y + 20}">${row.ours ? `<tspan class="best">${row.name}</tspan>` : row.name} <tspan class="dim">${row.version}</tspan></text>
${cells.join("\n")}`;
};
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="740" height="${height}" viewBox="0 0 740 ${height}" role="img" aria-labelledby="title">
<title id="title">Build time of ${pages} pages in seconds, ${date}</title>
<style>
text { font: 14px system-ui, -apple-system, "Segoe UI", Helvetica, Arial, sans-serif; fill: #1f2328 }
.end { text-anchor: end; font-variant-numeric: tabular-nums }
.best { font-weight: 700 }
.dim { fill: #59636e; font-size: 12px }
.back { fill: #ffffff }
.row { fill: none }
.ours { fill: #0969da; fill-opacity: 0.1 }
@media (prefers-color-scheme: dark) {
  text { fill: #f0f6fc }
  .back { fill: #0d1117 }
  .dim { fill: #9198a1 }
  .ours { fill: #4493f8; fill-opacity: 0.18 }
}
</style>
<rect width="740" height="${height}" rx="6" class="back"/>
<text x="16" y="24" class="best">Build time of ${pages.toLocaleString("en")} pages, in seconds</text>
${Object.values(COLUMNS)
  .map((title, c) => `<text x="${X[c]}" y="58" class="end dim">${title}</text>`)
  .join("\n")}
${rows.map(line).join("\n")}
<text x="16" y="${height - 12}" class="dim">${date} · ${machine}</text>
</svg>
`;

const markdown = `# Benchmark of ${date}

Build time of ${pages} pages, in seconds. Written every week by
[benchmark.yml](../../blob/main/.github/workflows/benchmark.yml); do not edit.

| | ${Object.values(COLUMNS).join(" | ")} |
|---|--:|--:|--:|
${rows
  .map(({ name, version, ours, times }) => {
    const cells = times.map((time, i) =>
      time === best[i] ? `**${seconds(time)}**` : seconds(time),
    );
    return `| ${ours ? `**${name}**` : name} ${version} | ${cells.join(" | ")} |`;
  })
  .join("\n")}

${machine}. Machines differ from one week to the next: compare the tools with each
other, not with last week. All results are in [history.jsonl](./history.jsonl).
`;

writeFileSync(join(folder, "results.svg"), svg);
writeFileSync(join(folder, "README.md"), markdown);
const history = {
  date,
  pages,
  machine,
  tools: rows.map(({ name, version, times }) => ({ name, version, times })),
};
appendFileSync(join(folder, "history.jsonl"), `${JSON.stringify(history)}\n`);
