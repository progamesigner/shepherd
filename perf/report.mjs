// Time identical and changing session reports against a local offline hc stub.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";

const root = path.resolve(process.argv[2] ?? ".");
const cli = path.join(root, "cli", "shepherd.mjs");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "shepherd-perf-report-"));

try {
  const hc = path.join(tmp, "hc");
  fs.writeFileSync(hc, '#!/bin/sh\necho "$@" >> "$HOME/records"\n', { mode: 0o700 });
  fs.writeFileSync(path.join(tmp, ".claude.json"), '{"oauthAccount":{"accountUuid":"demo"}}');
  const env = { ...process.env, PATH: `${tmp}:${process.env.PATH}`, HOME: tmp, HC_TERMINAL_ID: "t1" };

  for (const withQuota of [false, true]) {
    const samples = [];
    for (let n = 0; n < 20; n++) {
      const line = {
        model: { display_name: withQuota ? "Claude" : "Codex" },
        context_window: { used_percentage: Math.floor(n / 2) },
        ...(withQuota ? { rate_limits: { five_hour: { used_percentage: Math.floor(n / 2) } } } : {}),
      };
      const t0 = performance.now();
      execFileSync(process.execPath, [cli, "report"], { input: JSON.stringify(line), env });
      samples.push(performance.now() - t0);
    }
    samples.sort((a, b) => a - b);
    console.log(withQuota ? "quota" : "session", "median ms", samples[10].toFixed(2));
  }

  const lines = fs.readFileSync(path.join(tmp, "records"), "utf8").trim().split("\n");
  assert.equal(lines.length, 20);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
