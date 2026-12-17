import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, watch, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const BIN = join(root, "bin/shepherd");
const agents = ["claude", "copilot", "antigravity"];

function fixture() {
  const home = mkdtempSync(join(tmpdir(), "shepherd native statusline "));
  const env = { ...process.env, HOME: home, CLAUDE_CONFIG_DIR: home, XDG_CACHE_HOME: join(home, "cache"),
    HC_TERMINAL_ID: "test-native", HC_SCOPE: "native", PATH: home + ":" + process.env.PATH, TZ: "UTC" };
  writeFileSync(join(home, "hc"), '#!/bin/sh\nprintf "%s\\n" "$@" > "$HOME/labels"\n: > "$HOME/reported"\n', { mode: 0o755 });
  writeFileSync(join(home, "git"), '#!/bin/sh\nprintf "git\\n" >> "$HOME/git-calls"\nprintf "task-branch\\n"\n', { mode: 0o755 });
  const state = { workspace: { current_dir: home }, model: { display_name: "Test Model", id: "test-model" },
    effort: { level: "high" }, fast_mode: true, thinking: { enabled: true },
    context_window: { used_percentage: 12, current_context_used_percentage: 42.7, total_input_tokens: 427, context_window_size: 1000 },
    prompt_cache: { hit_ratio: 0.876, warm: true }, cost: { total_cost_usd: 1.25 }, plan_type: "max",
    rate_limits: { five_hour: { used_percentage: 17, resets_at: 4102444800 },
      seven_day: { used_percentage: 34, resets_at: 4102531200 } } };
  const run = (agent, mode, value = state, command = BIN) => execFileSync(command,
    ["statusline", agent, ...(mode ? ["--mode", mode] : [])], { env, input: JSON.stringify(value), encoding: "utf8" });
  return { home, env, state, run };
}

function reported(home, name = "reported") {
  return new Promise((resolve, reject) => {
    const watcher = watch(home, () => check());
    const timeout = setTimeout(() => { watcher.close(); reject(new Error("reporter did not finish")); }, 10000);
    function check() {
      if (!existsSync(join(home, name))) return;
      watcher.close(); clearTimeout(timeout); resolve();
    }
    check();
  });
}

for (const agent of agents) {
  test(`${agent} help exposes --mode and auto, with cache only for Claude`, () => {
    const { env } = fixture();
    const output = execFileSync(BIN, ["statusline", agent, "--help"], { env, encoding: "utf8" });
    assert.match(output, /--mode/); assert.match(output, /auto/);
    assert.equal(output.includes("|cache"), agent === "claude");
    for (const mode of ["unknown", ...(agent === "claude" ? [] : ["cache"])])
      assert.equal(spawnSync(BIN, ["statusline", agent, "--mode", mode], { env }).status, 2);
  });

  for (const mode of [undefined, "auto", "silent", "compact", "full", ...(agent === "claude" ? ["cache"] : [])]) {
    test(`${agent} ${mode ?? "default"} forwards actual reporter fields, with Git only for visible project modes`, async () => {
      const { home, state, run } = fixture();
      const output = run(agent, mode);
      const hidden = mode === "silent" || ((mode === undefined || mode === "auto") && agent !== "claude");
      const cache = mode === "cache" || ((mode === undefined || mode === "auto") && agent === "claude");
      if (hidden) assert.equal(output, "");
      else if (cache) assert.equal(output, "Cache 87%\n");
      else {
        assert.match(output, /Test Model/);
        assert.match(output, /ctx 42%/);
        if (mode === "full") { assert.match(output, /high/); assert.match(output, /1\.25/); }
      }
      await reported(home);
      assert.equal(existsSync(join(home, "git-calls")), !hidden && !cache);
      const labels = readFileSync(join(home, "labels"), "utf8").trim().split("\n");
      assert.deepEqual(labels.slice(0, 2), ["label", "test-native"]);
      const label = JSON.parse(labels.find(line => line.startsWith("shepherd.session=")).slice("shepherd.session=".length));
      assert.deepEqual(label, { v: 1, model: state.model.display_name, effort: "high", thinking: true,
        fast: true, ctx: 42, tokens: 427, size: 1000, model_id: "test-model", cache: 87, pr: null });
      const quota = JSON.parse(labels.find(line => line.startsWith("shepherd.quota=")).slice("shepherd.quota=".length));
      assert.equal(quota.plan, "max");
      assert.deepEqual(quota.five_hour, { used: 17, resets: 4102444800 });
      assert.deepEqual(quota.seven_day, { used: 34, resets: 4102531200 });
    });
  }

  test(`${agent} auto outside hc matches project, branch, model and context fallback`, () => {
    const { home, env, run } = fixture();
    delete env.HC_TERMINAL_ID;
    assert.equal(run(agent), `${basename(home)} · task-branch | Test Model | ctx 42%\n`);
    assert.equal(run(agent, "auto", { cwd: "/tmp/project", model: { id: "fallback-model" } }),
      "project · task-branch | fallback-model\n");
    assert.equal(run(agent, "auto", {}), "~ · task-branch | ?\n");
    assert.ok(!existsSync(join(home, "reported")));
  });
}

test("Claude cache handles cold, expiry, invalid ratios and absent values without Git", () => {
  const cases = [[undefined, "Cache —"], [null, "Cache —"], [{}, "Cache —"],
    [{ hit_ratio: 0, warm: true }, "Cache 0%"], [{ hit_ratio: 1 }, "Cache 100%"],
    [{ hit_ratio: -0.1 }, "Cache —"], [{ hit_ratio: 1.1 }, "Cache —"],
    [{ hit_ratio: 0.7, warm: false }, "Cache cold"], [{ hit_ratio: 0.7, caching_observed: false }, "Cache cold"],
    [{ hit_ratio: 0.7, expires_at: 1 }, "Cache cold"],
    [{ hit_ratio: 0.7, expires_at: 4102444800 }, "Cache 70% · expires 00:00"]];
  for (const [cache, text] of cases) {
    const { home, env, run } = fixture();
    delete env.HC_TERMINAL_ID;
    assert.equal(run("claude", "cache", { prompt_cache: cache }), text + "\n");
    assert.ok(!existsSync(join(home, "git-calls")));
  }
});

test("installed native statuslines forward the original JSON asynchronously and survive reinstall", async () => {
  const { home, env, state } = fixture();
  const installed = join(home, ".local/bin/shepherd");
  mkdirSync(join(home, ".codex"));
  const config = 'args = ["statusline", "codex", "--mode", "auto"]\n';
  writeFileSync(join(home, ".codex/config.toml"), config);
  for (let pass = 0; pass < 2; pass++) {
    execFileSync("sh", [join(root, "install.sh"), "--cli-only"],
      { env: { ...env, SHEPHERD_TARGET: home, COPILOT_HOME: join(home, ".copilot") } });
    assert.equal(readFileSync(join(home, ".codex/config.toml"), "utf8"), config);
    const reporter = join(home, ".local/bin/.shepherd-libexec/report");
    writeFileSync(reporter, `#!/usr/bin/env node
const fs = require('node:fs');
const prefix = process.env.HOME + '/' + process.env.STATUSLINE_PROBE;
let raw = ''; process.stdin.setEncoding('utf8'); process.stdin.on('data', chunk => raw += chunk);
process.stdin.on('end', () => {
 fs.writeFileSync(prefix + '-original', raw);
 fs.writeFileSync(prefix + '-ready', 'yes');
 const watcher = fs.watch(process.env.HOME, check);
 const timeout = setTimeout(() => watcher.close(), 5000);
 function check() {
  if (fs.existsSync(prefix + '-release')) { watcher.close(); clearTimeout(timeout); fs.writeFileSync(prefix + '-finished', 'yes'); }
 }
 check();
});\n`, { mode: 0o755 });
    env.STATUSLINE_PROBE = String(pass);
    const raw = JSON.stringify({ ...state, future: { preserve: [1, 2, 3] } }, null, 2) + "\n\n";
    assert.equal(execFileSync(installed, ["statusline", "antigravity", "--mode", "silent"],
      { env, input: raw, encoding: "utf8", timeout: 3000 }), "");
    await reported(home, pass + "-ready");
    assert.equal(readFileSync(join(home, pass + "-original"), "utf8"), raw);
    assert.ok(!existsSync(join(home, pass + "-finished")));
    writeFileSync(join(home, pass + "-release"), "yes");
    await reported(home, pass + "-finished");
    for (const agent of agents) {
      const result = spawnSync(installed, ["statusline", agent, "--help"], { env, encoding: "utf8" });
      assert.equal(result.status, 0); assert.match(result.stdout, /--mode.*auto/);
    }
  }
});

test("installed shepherd runs its helpers and reports without ~/.local/libexec", async () => {
  const { home, env, state, run } = fixture();
  const installed = join(home, ".local/bin/shepherd");
  execFileSync("sh", [join(root, "install.sh"), "--cli-only"],
    { env: { ...env, SHEPHERD_TARGET: home, COPILOT_HOME: join(home, ".copilot") } });
  assert.ok(!existsSync(join(home, ".local/libexec")));
  for (const agent of [...agents, "codex"]) {
    const result = spawnSync(installed, ["statusline", agent, "--help"], { env, encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr); assert.match(result.stdout, /auto/);
  }
  assert.equal(run("claude", "auto", state, installed), "Cache 87%\n");
  await reported(home);
  assert.match(readFileSync(join(home, "labels"), "utf8"), /shepherd\.session=/);
  for (const name of ["report", "handoff", "codex-statusline", "copilot-status"])
    assert.match(readFileSync(`${installed}-${name}`, "utf8"), new RegExp(`/\\.shepherd-libexec/${name}"`));
});
