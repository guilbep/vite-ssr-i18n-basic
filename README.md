# Benchmark of 2026-12-31

Build time of 2000 pages, in seconds. Written every week by
[benchmark.yml](../../blob/main/.github/workflows/benchmark.yml); do not edit.

| | First build | Nothing changed | One page edited |
|---|--:|--:|--:|
| **vite-ssr-i18n-basic** 3.5.0 | 1.31 | 0.59 | 0.73 |
| **vite-ssr-i18n-basic, incremental** 3.5.0 | 1.34 | **0.33** | **0.48** |
| Hugo 0.172.1 | **1.01** | 1.08 | 1.26 |
| Eleventy 3.2.0 | 1.85 | 1.96 | 2.41 |
| Astro 7.5.3 | 4.81 | 4.36 | 4.37 |
| VitePress 1.6.4 | 25.31 | 25.09 | 24.81 |
| Zensical 0.1.8 | 52.53 | 4.59 | 5.18 |

4 × INTEL(R) XEON(R) PLATINUM 8573C, Node v24.24.0. Machines differ from one week to the next: compare the tools with each
other, not with last week. All results are in [history.jsonl](./history.jsonl).
