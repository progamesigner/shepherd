import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { execFileSync } from "node:child_process";

const CLI = path.resolve("cli/shepherd.mjs");

function run(agent, args, input, env = {}) {
  return execFileSync(process.execPath, [CLI, "statusline", agent, ...args], {
    input: input ? JSON.stringify(input) : "",
    env: { ...process.env, HC_TERMINAL_ID: "", ...env },
    encoding: "utf8",
  });
}

test("statusline help exposes --mode and cache only for Claude", () => {
  assert.match(run("claude", ["--help"]).split("\n")[0], /--mode.*cache/);
  assert.doesNotMatch(run("copilot", ["--help"]).split("\n")[0], /cache/);
  assert.doesNotMatch(run("antigravity", ["--help"]).split("\n")[0], /cache/);
});

test("statusline modes format compact, full, silent, and Claude cache", () => {
  const sample = {
    cwd: "/tmp/demo",
    model: { display_name: "Claude Opus" },
    context_window: { used_percentage: 38.9 },
    effort: { level: "high" },
    cost: { total_cost_usd: 1.25 },
    prompt_cache: { warm: true, hit_ratio: 0.87, expires_at: Math.floor(Date.now() / 1000) + 600 },
  };
  assert.equal(run("claude", ["--mode", "silent"], sample), "");
  assert.match(run("claude", ["--mode", "compact"], sample), /^demo \| Claude Opus \| ctx 38%\n$/);
  assert.match(run("claude", ["--mode", "full"], sample), /^demo \| Claude Opus \| ctx 38% \| effort high \| \$1\.25\n$/);
  assert.match(run("claude", ["--mode", "cache"], sample), /^Cache 87% · expires \d\d:\d\d\n$/);
  assert.equal(run("claude", ["--mode", "cache"], { prompt_cache: { warm: false } }), "Cache cold\n");
  assert.equal(run("claude", ["--mode", "cache"], {}), "Cache —\n");
  assert.equal(run("antigravity", ["--mode", "auto"], sample, { HC_TERMINAL_ID: "t1" }), "");
});
