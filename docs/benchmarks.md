# Tests, benchmarks and releases

[Home](../README.md) · [Architecture](architecture.md)

## Run tests

All unit, CLI, mod, and installation tests live under [`tests/`](../tests) and run with Node.js's built-in test runner. CI runs them on Node.js 24. They need no install and no network, and the installation tests write only to temporary directories.

```sh
node --test tests/**/*.test.mjs tests/*.test.mjs
```

## Run performance scripts

Benchmarks live under [`perf/`](../perf):

```sh
node --expose-gc perf/render.mjs
node perf/hook.mjs
node perf/size.mjs
```

- `perf/render.mjs`: measures quota rendering, space Git scheduling, and chat history eviction/memory.
- `perf/hook.mjs`: times Codex hooks on unchanged and growing transcripts against a local offline `hc` stub.
- `perf/size.mjs`: counts handwritten vs. third-party source lines and measures fresh installation size.

## Package a release

Set the product version in `VERSION` (without the `v` prefix), then merge the change to `main`. Checks test and package pull requests and pushes to `main`. After the same commit has passed the `main` push checks, push its matching `v<version>` tag to create a GitHub Release automatically. Deleted tags and commits without successful `main` checks cannot release. Prerelease versions create prereleases.

Release reruns compare published assets with the rebuilt package and fail if they differ. Draft assets can be replaced before publication. The package, `shepherd.tar.gz`, is attached to the GitHub Release and leaves out `tests/` and `perf/`. This workflow does not publish to external package registries.
