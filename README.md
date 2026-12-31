# Benchmark of 2026-12-31

Build time of 2000 pages, in seconds. Written every week by
[benchmark.yml](../../blob/main/.github/workflows/benchmark.yml); do not edit.

| | First build | Nothing changed | One page edited |
|---|--:|--:|--:|
| **vite-ssr-i18n-basic** 3.5.0 | 0.97 | 0.58 | 0.63 |
| **vite-ssr-i18n-basic, incremental** 3.5.0 | 1.00 | **0.25** | **0.35** |
| Hugo 0.172.1 | **0.73** | 0.71 | 0.72 |
| Eleventy 3.2.0 | 1.37 | 1.35 | 1.34 |
| Astro 7.5.3 | 3.46 | 3.07 | 3.03 |
| VitePress 1.6.4 | 19.39 | 19.35 | 19.51 |
| Zensical 0.1.8 | 37.80 | 3.64 | 3.85 |

4 × Intel(R) Xeon(R) 6975P-C, Node v24.24.0. Machines differ from one week to the next: compare the tools with each
other, not with last week. All results are in [history.jsonl](./history.jsonl).
