// Run: node --test test/*.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";

const BIN = fileURLToPath(new URL("../bin/shepherd", import.meta.url));

// The footer's text for one statusline state, as Codex reads it.
function footer(state) {
  const request = { jsonrpc: "2.0", id: 1, method: "resources/read",
    params: { uri: "ui://shepherd-statusline/footer", _meta: { "com.openai/codex-statusline-state": state } } };
  const env = { ...process.env };
  delete env.HC_TERMINAL_ID;
  const reply = JSON.parse(execFileSync(BIN, ["statusline", "codex"], { input: JSON.stringify(request) + "\n", env }));
  const tree = JSON.parse(reply.result.contents[0].text);
  return tree.children.map((c) => c.children.join("")).filter((s) => s !== "·");
}
const limits = (primary, secondary) => ({ account: { rate_limits: [{ limit_id: "codex", limit_name: null, primary_limit: primary, secondary_limit: secondary }] } });
const window = (used, minutes) => ({ used_percent: used, window_minutes: minutes, resets_at: 1797779231 });

function resource(state, id = 1) {
  return JSON.stringify({ jsonrpc: "2.0", id, method: "resources/read", params: {
    uri: "ui://shepherd-statusline/footer", _meta: { "com.openai/codex-statusline-state": state },
  } }) + "\n";
}

function fixture() {
  const home = mkdtempSync(join(tmpdir(), "shepherd codex modes "));
  const env = { ...process.env, HOME: home, XDG_CACHE_HOME: join(home, "cache"),
    CLAUDE_CONFIG_DIR: home, HC_TERMINAL_ID: "test-codex", HC_SCOPE: "modes", PATH: home + ":" + process.env.PATH };
  writeFileSync(join(home, "hc"), '#!/bin/sh\nprintf "%s\\n" "$3" >> "$HOME/labels"\n', { mode: 0o755 });
  writeFileSync(join(home, "git"), '#!/bin/sh\nprintf "git\\n" >> "$HOME/git-calls"\nexit 1\n', { mode: 0o755 });
  writeFileSync(join(home, "bash"), '#!/bin/sh\nprintf "report\\n" >> "$HOME/report-calls"\nexec /bin/bash "$@"\n', { mode: 0o755 });
  const state = { thread: { workspace: { cwd: home }, model: { display_name: "Test model", id: "test-model",
    reasoning_level: "high", service_tier: "fast" }, usage: { context: { used_percentage: 42.6,
    used_tokens: 426, context_window_size: 1000 }, total: { cache_read_input_tokens: 75, total_input_tokens: 100 } } } };
  const run = (args = [], states = [state], command = BIN) => execFileSync(command,
    ["statusline", "codex", ...args], { input: states.map(resource).join(""), env, encoding: "utf8" });
  const trees = output => output.trim().split("\n").map(line => JSON.parse(JSON.parse(line).result.contents[0].text));
  return { home, env, state, run, trees };
}

test("full remains the default with identical MCP bytes", () => {
  const { home, env, run, trees } = fixture();
  delete env.HC_TERMINAL_ID;
  const output = run();
  assert.equal(output, run(["--mode", "full"]));
  assert.deepEqual(trees(output)[0].children.map(item => item.children[0]),
    [basename(home), "·", "⚡ Fast", "·", "Test model high", "·", "Context 43% used"]);
  assert.ok(existsSync(join(home, "git-calls")));
});

test("compact matches the model, effort and context contract and omits missing values", () => {
  const { env, state, run, trees } = fixture();
  delete env.HC_TERMINAL_ID;
  const row = children => ({ type: "row", props: { gap: 1, rowGap: 0, wrap: "wrap" }, children });
  const text = value => ({ type: "text", props: { color: "status-metadata" }, children: [value] });
  for (const [thread, expected] of [[state.thread, [text("Test model high · 43% ctx")]],
    [{}, []], [{ model: { reasoning_level: "low" } }, [text("low")]],
    [{ usage: { context: { used_percentage: 0 } } }, [text("0% ctx")]],
    [{ usage: { context: { used_percentage: "42" } } }, []]]) {
    assert.deepEqual(trees(run(["--mode", "compact"], [{ thread }]))[0], row(expected));
  }
});

for (const mode of ["full", "silent", "compact", "auto"]) {
  test(`${mode} serves real MCP resources and preserves actual reporter dedup`, () => {
    const { home, state, run, trees } = fixture();
    const changed = structuredClone(state);
    changed.thread.usage.context.used_percentage = 50.3;
    const results = trees(run(["--mode", mode], [state, state, changed, changed]));
    const labels = readFileSync(join(home, "labels"), "utf8").trim().split("\n").map(line => JSON.parse(line.slice("shepherd.session=".length)));
    assert.deepEqual(labels.map(label => label.ctx), [42, 50]);
    assert.deepEqual(labels[0], { v: 1, model: "Test model", effort: "high", thinking: false,
      fast: true, ctx: 42, tokens: 426, size: 1000, model_id: "test-model", cache: 75, pr: null });
    assert.equal(readFileSync(join(home, "report-calls"), "utf8"), "report\nreport\n");
    if (mode === "silent" || mode === "auto") assert.ok(results.every(tree => tree.children.length === 0));
    if (mode === "compact") assert.deepEqual(results[0].children[0].children, ["Test model high · 43% ctx"]);
    assert.equal(existsSync(join(home, "git-calls")), mode === "full");
  });
}

test("auto selects compact without a nonempty terminal ID and never invokes Git", () => {
  for (const terminal of [undefined, ""]) {
    const { home, env, run } = fixture();
    if (terminal === undefined) delete env.HC_TERMINAL_ID;
    else env.HC_TERMINAL_ID = terminal;
    assert.equal(run(["--mode", "auto"]), run(["--mode", "compact"]));
    assert.ok(!existsSync(join(home, "git-calls")));
    assert.ok(!existsSync(join(home, "report-calls")));
  }
});

test("invalid mode arguments fail before serving MCP", () => {
  for (const args of [["--mode"], ["--mode", "unknown"]]) {
    const result = spawnSync(BIN, ["statusline", "codex", ...args], { input: resource({}), encoding: "utf8" });
    assert.equal(result.status, 2);
    assert.equal(result.stdout, "");
  }
});

test("CLI install and reinstall preserve Codex's selected mode and alias arguments", () => {
  const { home, env, state, run } = fixture();
  mkdirSync(join(home, ".codex"));
  const config = '[mcp_servers.shepherd-statusline]\ncommand = "shepherd"\nargs = ["statusline", "codex", "--mode", "auto"]\n';
  const configPath = join(home, ".codex/config.toml");
  writeFileSync(configPath, config);
  const installed = join(home, ".local/bin/shepherd");
  for (let pass = 0; pass < 2; pass++) {
    execFileSync("sh", [fileURLToPath(new URL("../install.sh", import.meta.url)), "--cli-only"],
      { env: { ...env, SHEPHERD_TARGET: home, COPILOT_HOME: join(home, ".copilot") } });
    assert.equal(readFileSync(configPath, "utf8"), config);
    assert.match(execFileSync(installed, ["statusline", "codex", "--help"], { encoding: "utf8" }),
      /silent,compact,full,auto/);
    for (const mode of ["full", "compact", "silent", "auto"]) {
      const args = ["--mode", mode];
      const expected = run(args);
      assert.equal(run(args, [state], installed), expected);
      assert.equal(execFileSync(join(home, ".local/bin/shepherd-codex-statusline"), args,
        { input: resource(state, 0), env, encoding: "utf8" }), expected);
    }
  }
  assert.equal(readFileSync(join(home, ".local/bin/.shepherd-libexec/codex-statusline.bak"), "utf8"),
    readFileSync(join(home, ".local/bin/.shepherd-libexec/codex-statusline"), "utf8"));
});

test("a weekly primary window is labelled weekly, with no 5h", () => {
  const items = footer(limits(window(1, 10080), null));
  assert.ok(items.includes("weekly 99% left"), items.join(" | "));
  assert.ok(!items.some((s) => s.startsWith("5h")), items.join(" | "));
});

test("5h and weekly windows are labelled by their length", () => {
  const items = footer(limits(window(83, 300), window(88, 10080)));
  assert.deepEqual(items.filter((s) => s.endsWith("left")), ["5h 17% left", "weekly 12% left"]);
});
