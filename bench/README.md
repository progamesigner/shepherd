# Reproducing the Shepherd measurements

Run these commands from this checkout on Linux with Node 24, Python 3, Bash and jq. Use a clean checkout of `f8e5249` as the baseline. Both revisions run against the same benchmark code. Each CLI run creates a temporary home, a synthetic account and a local stand-in for hc.

```sh
node --test
for revision in /path/to/baseline .; do
    node bench/render.mjs "$revision" 16
    node bench/render.mjs "$revision" 256
    python3 bench/report.py "$revision"
    python3 bench/size.py "$revision"
done
```

## Local results

Node 24.24.0 on Linux, with 256 terminals and spaces. Figures vary with load. Each row gives the median across five Node processes, after 30 warmup calls and 100 measured calls per process.

| Operation | Time before → after | CPU before → after | JS bytes allocated per call |
| --- | --- | --- | --- |
| Redraw the usage footer | 1.298 → 0.141 ms | 1.865 → 0.223 ms | 716,888 → 72,406 |
| Change one label and redraw | 1.224 → 0.275 ms | 1.560 → 0.522 ms | 669,909 → 119,761 |
| Check which spaces need Git updates | 1.501 → 0.158 ms | 1.942 → 0.271 ms | 408,458 → 121,822 |

The host supplies eight Claude accounts and one pane per space. The footer reads terminal, agent, pane and space lists four times per redraw in total, down from eight. The space check finds all directories due for a first query. The benchmark measures the decision and excludes Git execution. V8 reports cumulative allocation between forced collections through `--trace-gc-nvp`. Allocations include garbage. The host stubs omit native drawing, IPC and network costs.

At 16 terminals, the same operations took 0.124 → 0.042 ms, 0.130 → 0.062 ms and 0.041 → 0.010 ms respectively. Short calls are especially sensitive to timing noise.

**Chat.** Ingesting 4,000 calls with 4,000-byte results took 86.8 → 71.6 ms, including input generation. Both revisions display the latest 600 calls. The heap increase after garbage collection fell from 16.56 MB to 2.61 MB. Process RSS at that point fell from 110.49 MB to 83.36 MB. This is a Node process with the simulated host, so the numbers do not establish Herdr App's total memory use.

**Status line.** The offline script alternates fresh and repeated input. One paired run measured 73.14 → 31.95 ms for session reports and 75.24 → 33.35 ms with quota. Aggregate child CPU for 40 calls was 3,235 → 1,317 ms in that run. CPU totals can spike on a busy host. Both versions wrote 20 updates. This benchmark has no live provider or model traffic.

**Size.** Counting runtime source including comments and blank lines, Shepherd went from 9,319 to 9,128 lines. Changes and History contributed another 2,680 lines in each version. The count skips links, tests, benchmarks, assets and configuration. A fresh install without Copilot or OpenCode went from 719,838 to 715,429 bytes. The source and installation sizes remain well above half the baseline.
