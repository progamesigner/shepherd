# Tests and benchmarks

[Home](../README.md) · [Architecture](architecture.md)

## Run the tests

From the repository root, use Node 24, Python 3, Bash and jq.

```sh
node --test
```

The tests use temporary homes, stand-in commands and a simulated Herdr host. For changes to the layout, also open Herdr App and check the affected view.

## Compare two revisions

The results below compare `f8e5249` with `7462c2e` on Linux. The largest speedup was in the usage footer. Chat retained less data, but its processing time changed much less. Total handwritten source grew as tests and examples were added.

Run the same scripts from the newer checkout for both revisions. Replace `/path/to/baseline` with a clean checkout of `f8e5249`. The CLI benchmark creates a temporary home, a synthetic account and a local stand-in for `hc`.

```sh
for revision in /path/to/baseline .; do
    node bench/render.mjs "$revision" 16
    node bench/render.mjs "$revision" 256
    python3 bench/report.py "$revision"
    python3 bench/size.py "$revision"
done
```

## Rendering and Git checks

Node 24.24.0 on Linux, with 256 terminals and spaces. Figures vary with load. Each row gives the median across five Node processes, after 30 warmup calls and 100 measured calls per process.

| Operation | Time before → after | CPU before → after | JS bytes allocated per call |
| --- | --- | --- | --- |
| Redraw the usage footer | 1.258 → 0.103 ms | 1.935 → 0.304 ms | 717,177 → 50,964 |
| Change one label and redraw | 1.192 → 0.224 ms | 1.585 → 0.388 ms | 670,737 → 112,393 |
| Check which spaces need Git updates | 1.432 → 0.155 ms | 1.748 → 0.270 ms | 408,705 → 121,822 |

The [render benchmark](../bench/render.mjs) supplies eight Claude accounts and one pane per space. The footer reads terminal, agent, pane and space lists four times per redraw in total, down from eight. The space check finds all directories due for a first query. The benchmark measures the decision and excludes Git execution. V8 reports cumulative allocation between forced collections through `--trace-gc-nvp`. Allocations include garbage. The simulated host skips drawing, communication between processes and network requests.

At 16 terminals, the same operations took 0.1133 → 0.0281 ms, 0.1238 → 0.0636 ms and 0.0417 → 0.0099 ms respectively. Short calls are especially sensitive to timing noise.

## Chat memory

Ingesting 4,000 calls with 4,000-byte results took 81.3 → 68.9 ms, including input generation. Both revisions display the latest 600 calls. The amount of JavaScript data still in memory after garbage collection fell from 16.56 MB to 2.61 MB. The memory resident in RAM for the whole process (RSS) at that point fell from 110.49 MB to 83.36 MB. This is a Node process with the simulated host, so the numbers do not establish Herdr App's total memory use.

## Status line

The [offline script](../bench/report.py) alternates fresh and repeated input. One paired run measured 74.74 → 30.64 ms for session reports and 71.47 → 30.67 ms with quota. Aggregate child CPU for 40 calls was 3,201 → 1,242 ms in that run. CPU totals can spike on a busy host. Both versions wrote 20 updates and reported a peak child RSS of 15,360 KiB. This benchmark has no live provider or model traffic.

## Source and installation size

The [size script](../bench/size.py) counts physical lines, including comments and blank lines, in Git-tracked and unignored new source files. It counts linked sources once. The count covers JavaScript, shell scripts, Python and extensionless commands in `bin` and `libexec`. It excludes configuration, layouts in JSON, artwork, licenses and prose.

| Source | f8e5249 | 7462c2e |
| --- | ---: | ---: |
| Runtime and installer | 9,319 | 9,040 |
| Tests and test helpers | 560 | 992 |
| Benchmarks and examples | 0 | 197 |
| **Handwritten total** | **9,879** | **10,229** |
| Third-party Changes and History | 2,358 | 2,358 |

The third-party row covers both vendored directories in full, including local edits. Heavily adapted Herdr views count toward Shepherd. The half-size target is 4,939 lines. A fresh install without Copilot or OpenCode went from 719,838 to 715,580 bytes.
