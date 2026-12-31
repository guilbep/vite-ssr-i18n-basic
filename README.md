# Benchmark of 2026-12-31

Build time of 2000 pages, in seconds. Written every week by
[benchmark.yml](../../blob/main/.github/workflows/benchmark.yml); do not edit.

| | First build | Nothing changed | One page edited |
|---|--:|--:|--:|
| **vite-ssr-i18n-basic** 3.7.0 | **0.53** | 0.41 | 0.48 |
| **vite-ssr-i18n-basic, incremental** 3.7.0 | 0.54 | **0.24** | **0.32** |
| **vite-ssr-i18n-basic, marked** 3.7.0 | 0.92 | 0.44 | 0.53 |
| Hugo 0.172.1 | 0.69 | 0.69 | 0.83 |
| Eleventy 3.2.0 | 1.29 | 1.24 | 1.45 |
| Astro 7.5.3 | 2.77 | 2.56 | 2.53 |
| VitePress 1.6.4 | 14.99 | 15.02 | 15.14 |
| Zensical 0.1.8 | 31.23 | 3.20 | 3.27 |

4 × AMD EPYC 9V45 96-Core Processor, Node v24.24.0. Machines differ from one week to the next: compare the tools with each
other, not with last week. All results are in [history.jsonl](./history.jsonl).
