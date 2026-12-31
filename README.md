# Benchmark of 2026-12-31

Build time of 2000 pages, in seconds. Written every week by
[benchmark.yml](../../blob/main/.github/workflows/benchmark.yml); do not edit.

| | First build | Nothing changed | One page edited |
|---|--:|--:|--:|
| **vite-ssr-i18n-basic** 4.2.0 | 0.67 | 0.53 | 0.62 |
| **vite-ssr-i18n-basic, incremental** 4.2.0 | 0.69 | 0.30 | 0.38 |
| **vite-ssr-i18n-basic, own build command** 4.2.0 | **0.57** | 0.39 | 0.51 |
| **vite-ssr-i18n-basic, own command and incremental** 4.2.0 | 0.60 | **0.17** | **0.27** |
| **vite-ssr-i18n-basic, marked** 4.2.0 | 1.18 | 0.51 | 0.67 |
| Hugo 0.172.1 | 0.87 | 0.89 | 1.00 |
| Eleventy 3.2.0 | 1.71 | 1.79 | 1.90 |
| Astro 7.5.3 | 3.76 | 3.50 | 3.50 |
| VitePress 1.6.4 | 20.98 | 20.71 | 20.59 |
| Zensical 0.1.8 | 43.92 | 4.25 | 4.40 |

4 × AMD EPYC 9V74 80-Core Processor, Node v24.24.0. Machines differ from one week to the next: compare the tools with each
other, not with last week. All results are in [history.jsonl](./history.jsonl).
