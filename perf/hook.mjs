// Time hooks on unchanged and growing transcripts against a local offline hc stub.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";

const root = path.resolve(process.argv[2] ?? ".");
const cli = path.join(root, "cli", "shepherd.mjs");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "shepherd-perf-hook-"));

try {
  const hc = path.join(tmp, "hc");
  fs.writeFileSync(hc, '#!/bin/sh\necho "$@" >> "$HOME/records"\n', { mode: 0o700 });
  const env = { ...process.env, PATH: `${tmp}:${process.env.PATH}`, HOME: tmp, XDG_CACHE_HOME: tmp, HC_TERMINAL_ID: "t1" };
  const file = path.join(tmp, "session.jsonl");
  fs.writeFileSync(file, '{"type":"turn_context","payload":{"model":"demo","effort":"medium"}}\n');
  const input = JSON.stringify({ transcript_path: file });
  for (const changing of [false, true]) {
    const samples = [];
    for (let n = 0; n < 20; n++) {
      if (changing) {
        const info = { model_context_window: 200000, last_token_usage: { total_tokens: n + 20000 } };
        fs.appendFileSync(file, JSON.stringify({ type: "event_msg", payload: { type: "token_count", info } }) + "\n");
      }
      const t0 = performance.now();
      execFileSync(process.execPath, [cli, "hook", "codex", "Stop"], { input, env });
      samples.push(performance.now() - t0);
    }
    samples.sort((a, b) => a - b);
    console.log(changing ? "growing" : "unchanged", "median ms", samples[10].toFixed(2));
  }

  const lines = fs.readFileSync(path.join(tmp, "records"), "utf8").trim().split("\n");
  assert.equal(lines.length, 40);
  assert.ok(lines.every(line => line.includes("shepherd.session=") && line.includes("shepherd.activity=")));
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
