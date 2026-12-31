# Benchmark of 2026-12-31

Build time of 2000 pages, in seconds. Written every week by
[benchmark.yml](../../blob/main/.github/workflows/benchmark.yml); do not edit.

| | First build | Nothing changed | One page edited |
|---|--:|--:|--:|
| **vite-ssr-i18n-basic** 3.7.0 | 1.32 | 0.68 | 0.69 |
| **vite-ssr-i18n-basic, md4w** 3.7.0 | **0.74** | 0.58 | 0.68 |
| **vite-ssr-i18n-basic, md4w, incremental** 3.7.0 | 0.78 | **0.32** | **0.42** |
| Hugo 0.172.1 | 1.00 | 1.01 | 1.09 |
| Eleventy 3.2.0 | 1.95 | 1.92 | 2.07 |
| Astro 7.5.3 | 4.16 | 3.87 | 3.93 |
| VitePress 1.6.4 | 23.00 | 23.89 | 23.43 |
| Zensical 0.1.8 | 49.03 | 4.75 | 4.92 |

4 × AMD EPYC 9V74 80-Core Processor, Node v24.24.0. Machines differ from one week to the next: compare the tools with each
other, not with last week. All results are in [history.jsonl](./history.jsonl).
