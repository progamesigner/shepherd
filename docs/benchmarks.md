# Tests and Performance

[Home](../README.md) · [Architecture](architecture.md)

## Run tests

All unit, CLI, mod, and installation tests live under [`tests/`](../tests) and run with Node.js 22/24's built-in test runner:

```sh
node --test tests/**/*.test.mjs tests/*.test.mjs
```

## Run performance scripts

Benchmarks live under [`perf/`](../perf):

```sh
node --expose-gc perf/render.mjs
node perf/report.mjs
node perf/size.mjs
```

- `perf/render.mjs`: measures quota rendering, space Git scheduling, and chat history eviction/memory.
- `perf/report.mjs`: times `shepherd report` end-to-end against a local offline `hc` stub.
- `perf/size.mjs`: counts handwritten vs. third-party source lines and measures fresh installation size.
