import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

const CLI = path.resolve("cli/shepherd.mjs");

function makeHarness() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "shepherd-emit-test-"));
  const log = path.join(dir, "hc.log");
  const hc = path.join(dir, "hc");
  fs.writeFileSync(hc, `#!/bin/sh\nprintf '%s\\n' "$@" >> "${log}"\nprintf -- '---\\n' >> "${log}"\n`, { mode: 0o755 });
  const env = {
    ...process.env,
    HOME: dir,
    XDG_CACHE_HOME: path.join(dir, "cache"),
    PATH: `${dir}:${process.env.PATH}`,
    HC_TERMINAL_ID: "t42",
    HC_SCOPE: "test",
  };
  const run = (args, input = "") => execFileSync(process.execPath, [CLI, ...args], { input, env, encoding: "utf8" });
  const readHcCalls = () => {
    if (!fs.existsSync(log)) return [];
    return fs.readFileSync(log, "utf8").split("---\n").filter(Boolean).map(c => c.trim().split("\n"));
  };
  const lastActivityLabel = () => {
    const calls = readHcCalls();
    for (let i = calls.length - 1; i >= 0; i--) {
      const arg = calls[i].find(a => a.startsWith("shepherd.activity="));
      if (arg) return JSON.parse(arg.slice("shepherd.activity=".length));
    }
    return null;
  };
  return { dir, env, run, readHcCalls, lastActivityLabel, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

test("shepherd event emit writes rolling NDJSON and projects shepherd.activity label via hc", () => {
  const h = makeHarness();
  try {
    h.run(["event", "emit", "session.started", JSON.stringify({ agent: "claude" })]);
    h.run(["event", "emit"], [
      JSON.stringify({ type: "turn.started", prompt: "Add v2" }),
      JSON.stringify({ type: "tool.started", id: "u1", name: "Edit", input: { file_path: "core/activity.js" } }),
    ].join("\n") + "\n");

    const state = h.lastActivityLabel();
    assert.equal(state.v, 2);
    assert.equal(state.phase, "working");
    assert.equal(state.turn, 1);
    assert.equal(state.tool.kind, "edit");
    assert.equal(state.tool.path, "core/activity.js");
    assert.deepEqual(state.touched, ["core/activity.js"]);

    const tailed = h.run(["event", "list", "--tail", "2"]).trim().split("\n").map(l => JSON.parse(l));
    assert.equal(tailed.length, 2);
    assert.equal(tailed[0].type, "turn.started");
    assert.equal(tailed[1].type, "tool.started");

    const stateOut = JSON.parse(h.run(["event", "state"]));
    assert.deepEqual(stateOut, state);

    // Cross-terminal reads with a different HC_SCOPE still find the same terminal log.
    const crossState = JSON.parse(execFileSync(process.execPath, [CLI, "event", "state", "--terminal", "t42"], {
      env: { ...h.env, HC_TERMINAL_ID: "t99", HC_SCOPE: "other-terminal-scope" },
      encoding: "utf8",
    }));
    assert.deepEqual(crossState, state);
  } finally {
    h.cleanup();
  }
});

test("shepherd hook claude translates native hook events into canonical activity state", () => {
  const h = makeHarness();
  try {
    h.run(["hook", "claude", "SessionStart"], "{}");
    h.run(["hook", "claude", "UserPromptSubmit"], JSON.stringify({ prompt: "Run tests" }));
    h.run(["hook", "claude", "PreToolUse"], JSON.stringify({
      tool_use_id: "tu_1",
      tool_name: "Bash",
      tool_input: { command: "node --test" },
    }));

    let state = h.lastActivityLabel();
    assert.equal(state.phase, "working");
    assert.equal(state.tool.kind, "exec");
    assert.equal(state.tool.summary, "node --test");

    h.run(["hook", "claude", "PermissionRequest"], JSON.stringify({
      tool_use_id: "tu_1",
      message: "Run shell command node --test?",
    }));
    state = h.lastActivityLabel();
    assert.equal(state.phase, "blocked");
    assert.equal(state.attention.kind, "permission");
    assert.equal(state.attention.choices.length, 2);

    h.run(["hook", "claude", "PostToolUseFailure"], JSON.stringify({
      tool_use_id: "tu_1",
      tool_name: "Bash",
      error: "exit 1",
    }));
    h.run(["hook", "claude", "Stop"], JSON.stringify({ stop_reason: "done" }));
    state = h.lastActivityLabel();
    assert.equal(state.phase, "idle");
    assert.equal(state.streak, 1);
    assert.equal(state.last_error.summary, "exit 1");
  } finally {
    h.cleanup();
  }
});

test("shepherd hook copilot emits canonical activity state for camelCase and PascalCase events", () => {
  const h = makeHarness();
  try {
    h.run(["hook", "copilot", "sessionStart"], "{}");
    h.run(["hook", "copilot", "userPromptSubmitted"], JSON.stringify({ prompt: "Check VERSION" }));
    h.run(["hook", "copilot", "preToolUse"], JSON.stringify({
      toolUseId: "cp_1",
      toolName: "edit",
      toolArgs: { path: "README.md" },
    }));
    const state = h.lastActivityLabel();
    assert.equal(state.phase, "working");
    assert.equal(state.turn, 1);
    assert.equal(state.tool.kind, "edit");
    assert.equal(state.tool.path, "README.md");

    h.run(["hook", "copilot", "permissionRequest"], JSON.stringify({ message: "Allow bash?" }));
    const blocked = h.lastActivityLabel();
    assert.equal(blocked.phase, "blocked");
    assert.equal(blocked.attention.prompt, "Allow bash?");
    h.run(["hook", "copilot", "agentStop"], "{}");
    assert.equal(h.lastActivityLabel().phase, "idle");
    // Watcher was removed: copilot hook never calls hc read or hc get.
    assert.equal(h.readHcCalls().some(c => c[0] === "read" || c[0] === "get"), false);
  } finally {
    h.cleanup();
  }
});

test("shepherd act respond enforces stale-attention guard, sends hc keys, and resolves state", () => {
  const h = makeHarness();
  try {
    h.run(["event", "emit", "attention.requested", JSON.stringify({
      id: "att_99",
      kind: "permission",
      prompt: "Allow git push?",
      choices: [{ id: "allow", label: "Allow", keys: ["1"] }, { id: "deny", label: "Deny", keys: ["2"] }],
    })]);

    // Stale attention id is rejected cleanly with exit code 10 and no hc keys call.
    let staleErr = null;
    try {
      h.run(["act", "t42", "respond", "allow", "--id", "att_old"]);
    } catch (err) {
      staleErr = err;
    }
    assert.equal(staleErr?.status, 10);
    assert.equal(JSON.parse(staleErr.stdout).error, "stale_attention");
    assert.equal(h.readHcCalls().some(c => c[0] === "keys"), false);

    // Matching id sends resolved keys and transitions shepherd.activity to working.
    const res = JSON.parse(h.run(["act", "t42", "respond", "allow", "--id", "att_99"]));
    assert.equal(res.ok, true);
    assert.deepEqual(res.keys, ["1"]);
    assert.ok(h.readHcCalls().some(c => c[0] === "keys" && c[1] === "t42" && c[2] === "1"));
    assert.equal(h.lastActivityLabel().phase, "working");
    assert.equal(h.lastActivityLabel().attention, null);
  } finally {
    h.cleanup();
  }
});

test("shepherd act prompt, cancel, and handoff dispatch hc commands and update state", () => {
  const h = makeHarness();
  try {
    h.run(["event", "emit", "turn.started", JSON.stringify({ prompt: "Initial" })]);

    const p = JSON.parse(h.run(["act", "t42", "prompt", "Focus on tests"]));
    assert.equal(p.ok, true);
    assert.equal(p.transport, "hc.send");
    assert.ok(h.readHcCalls().some(c => c[0] === "send" && c[1] === "t42" && c[2] === "Focus on tests"));

    const c = JSON.parse(h.run(["act", "t42", "cancel"]));
    assert.equal(c.ok, true);
    assert.equal(c.transport, "hc.interrupt");
    assert.ok(h.readHcCalls().some(c => c[0] === "interrupt" && c[1] === "t42"));
    assert.equal(h.lastActivityLabel().phase, "idle");

    const ho = JSON.parse(h.run(["act", "t99", "handoff", "Review protocol v2"]));
    assert.equal(ho.ok, true);
    assert.equal(ho.from, "t42");
    assert.equal(ho.terminal, "t99");
    assert.equal(ho.transport, "hc.label");
    assert.ok(h.readHcCalls().some(c => c[0] === "label" && c[1] === "t99" && c[2].startsWith("shepherd.handoff=")));
    const targetState = JSON.parse(h.run(["event", "state", "--terminal", "t99"]));
    assert.equal(targetState.phase, "blocked");
    assert.equal(targetState.attention.kind, "handoff");
    assert.equal(targetState.attention.prompt, "Review protocol v2");
  } finally {
    h.cleanup();
  }
});

test("shepherd hook antigravity translates camelCase payloads, gates PreInvocation, and emits {}", () => {
  const h = makeHarness();
  try {
    const out1 = h.run(["hook", "antigravity", "SessionStart"], JSON.stringify({ conversationId: "c1" }));
    assert.equal(out1.trim(), "{}");

    h.run(["hook", "antigravity", "PreInvocation"], JSON.stringify({ invocationNum: 0, lastUserInput: "Fix bug" }));
    h.run(["hook", "antigravity", "PreInvocation"], JSON.stringify({ invocationNum: 1, lastUserInput: "Fix bug" }));
    assert.equal(h.lastActivityLabel().turn, 1);

    const out2 = h.run(["hook", "antigravity", "PreToolUse"], JSON.stringify({
      toolCall: { id: "tc1", name: "run_command", args: { CommandLine: "node --test" } },
    }));
    assert.equal(out2.trim(), "{}");
    let state = h.lastActivityLabel();
    assert.equal(state.tool.kind, "exec");
    assert.equal(state.tool.summary, "node --test");

    h.run(["hook", "antigravity", "PostToolUse"], JSON.stringify({
      toolCall: { id: "tc1", name: "run_command" },
      error: "exit status 1",
    }));
    h.run(["hook", "antigravity", "Stop"], JSON.stringify({ terminationReason: "ERROR", error: "exit status 1" }));
    state = h.lastActivityLabel();
    assert.equal(state.phase, "error");
    assert.equal(state.streak, 1);
    assert.equal(state.last_error.summary, "exit status 1");
  } finally {
    h.cleanup();
  }
});

test("shepherd hook codex handles hooks.json events and notify turn-complete payloads", () => {
  const h = makeHarness();
  try {
    h.run(["hook", "codex", "SessionStart"], "{}");
    h.run(["hook", "codex", "UserPromptSubmit"], JSON.stringify({ prompt: "Refactor core" }));
    h.run(["hook", "codex", "PreToolUse"], JSON.stringify({
      call_id: "c1",
      tool_name: "Write",
      tool_input: { file_path: "core/activity.js" },
    }));
    let state = h.lastActivityLabel();
    assert.equal(state.tool.kind, "edit");
    assert.deepEqual(state.touched, ["core/activity.js"]);

    h.run(["hook", "codex", "notify"], JSON.stringify({
      type: "agent-turn-complete",
      "last-assistant-message": "All done",
    }));
    state = h.lastActivityLabel();
    assert.equal(state.phase, "idle");
    assert.equal(state.tool, null);
  } finally {
    h.cleanup();
  }
});

test("shepherd hook opencode handles session, tool, and permission lifecycle events", () => {
  const h = makeHarness();
  try {
    h.run(["hook", "opencode", "session.created"], "{}");
    h.run(["hook", "opencode", "session.busy"], JSON.stringify({ prompt: "Audit hooks" }));
    h.run(["hook", "opencode", "tool.execute.before"], JSON.stringify({
      callID: "oc1",
      tool: "grep",
      args: { pattern: "LABELS" },
    }));
    assert.equal(h.lastActivityLabel().tool.kind, "search");

    h.run(["hook", "opencode", "permission.asked"], JSON.stringify({ id: "perm1", title: "Run rm?" }));
    let state = h.lastActivityLabel();
    assert.equal(state.phase, "blocked");
    assert.equal(state.attention.id, "perm1");

    h.run(["hook", "opencode", "permission.replied"], JSON.stringify({ id: "perm1", reply: "once" }));
    assert.equal(h.lastActivityLabel().phase, "working");

    h.run(["hook", "opencode", "session.idle"], "{}");
    assert.equal(h.lastActivityLabel().phase, "idle");
  } finally {
    h.cleanup();
  }
});

test("rolling NDJSON log trims above threshold while keeping seq monotonic", () => {
  const h = makeHarness();
  try {
    const batch = [];
    for (let i = 0; i < 650; i++) {
      batch.push(JSON.stringify({ type: "artifact.touched", kind: "file", path: `f${i % 20}.js`, at: 1000 + i }));
    }
    h.run(["event", "emit"], batch.join("\n") + "\n");
    const lines = h.run(["event", "list"]).trim().split("\n");
    assert.equal(lines.length, 500);
    const state = JSON.parse(h.run(["event", "state"]));
    assert.equal(state.seq, 650);
    assert.equal(state.touched.length, 12);
  } finally {
    h.cleanup();
  }
});

test("hooks publish session and activity together without a footer", t => {
  const h = makeHarness();
  t.after(h.cleanup);
  const file = path.join(h.dir, "session.jsonl");
  const write = (...rows) => fs.writeFileSync(file, rows.map(r => JSON.stringify(r)).join("\n") + "\n");
  const hook = (agent, data, event = "Stop") => {
    const count = h.readHcCalls().length;
    const result = h.run(["hook", agent, event], JSON.stringify(data));
    assert.equal(result, agent === "antigravity" ? "{}\n" : "");
    const calls = h.readHcCalls();
    assert.equal(calls.length, count + 1);
    const args = calls.at(-1);
    assert.ok(args.some(a => a.startsWith("shepherd.activity=")));
    const label = args.find(a => a.startsWith("shepherd.session="));
    return label && JSON.parse(label.slice("shepherd.session=".length) || "null");
  };

  const codex = { transcript_path: file, session_id: "first" };
  write({ type: "turn_context", payload: { model: "gpt-test", effort: "high" } });
  const tokens = JSON.stringify({ type: "event_msg", payload: { type: "token_count", info: {
    model_context_window: 258400, last_token_usage: { total_tokens: 70547 },
    total_token_usage: { input_tokens: 100, cached_input_tokens: 98 },
  } } });
  fs.appendFileSync(file, tokens.slice(0, 30));
  assert.equal(hook("codex", codex, "SessionStart").model, "gpt-test");
  fs.appendFileSync(file, tokens.slice(30) + "\n");
  const c = hook("codex", codex);
  assert.deepEqual([c.effort, c.tokens, c.size, c.ctx, c.cache], ["high", 70547, 258400, 24, 98]);
  assert.equal(hook("codex", { ...codex, agent_id: "child" }), undefined);
  write({ type: "turn_context", payload: { model: "new" } });
  assert.equal(hook("codex", codex).tokens, null);
  assert.equal(hook("codex", { session_id: "next" }, "SessionStart"), null);

  write({ type: "assistant", effort: "max", message: { model: "claude-test", usage: {
    input_tokens: 10, cache_read_input_tokens: 80, cache_creation_input_tokens: 10, output_tokens: 4,
  } } });
  const claude = hook("claude", { transcript_path: file, context_window: { context_window_size: 1000 } });
  assert.deepEqual([claude.model, claude.effort, claude.tokens, claude.ctx, claude.cache],
    ["claude-test", "max", 100, 10, 80]);
  const dir = path.join(h.dir, ".copilot", "session-state", "demo");
  h.env.COPILOT_HOME = path.join(h.dir, ".copilot");
  fs.mkdirSync(dir, { recursive: true });
  write({ type: "session.usage_record", data: { usage: { model: "copilot-test", reasoningEffort: "low",
    inputTokens: 60, cacheReadTokens: 30, maxPromptTokens: 200 } } });
  fs.copyFileSync(file, path.join(dir, "events.jsonl"));
  const copilot = hook("copilot", { sessionId: "demo" }, "agentStop");
  assert.deepEqual([copilot.model, copilot.effort, copilot.ctx, copilot.cache], ["copilot-test", "low", 30, 50]);

  write({ type: "PLANNER_RESPONSE", model: "gemini-test-high", input_tokens: 80, cache_read_tokens: 20 });
  const agy = hook("antigravity", { transcriptPath: file, conversationId: "demo" });
  assert.deepEqual([agy.model, agy.effort, agy.tokens, agy.ctx, agy.cache], ["gemini-test", "high", 100, null, 20]);
});

test("footer commands never spawn a reporter inside Herdr", t => {
  const h = makeHarness();
  t.after(h.cleanup);
  const preload = path.join(h.dir, "spawn.cjs");
  fs.writeFileSync(preload, `require("node:child_process").spawn = () => process.exit(91);`);
  h.env.NODE_OPTIONS = "--require=" + preload;
  const model = { display_name: "demo" };
  for (const mode of ["auto", "silent", "compact", "full", "cache"]) {
    for (const agent of ["claude", "copilot", "antigravity"]) {
      if (mode === "cache" && agent !== "claude") continue;
      const out = h.run(["statusline", agent, "--mode", mode], JSON.stringify({ model }));
      if (mode === "silent" || (mode === "auto" && agent !== "claude")) assert.equal(out, "");
      else assert.match(out, /demo|Cache/);
    }
    if (mode === "cache") continue;
    const response = h.run(["statusline", "codex", "--mode", mode], JSON.stringify({
      id: 1, method: "resources/read", params: { uri: "ui://shepherd-statusline/footer",
        _meta: { "com.openai/codex-statusline-state": { thread: { model } } } },
    }));
    const row = JSON.parse(JSON.parse(response).result.contents[0].text);
    assert.equal(row.children.length === 0, mode === "silent" || mode === "auto");
  }
  assert.deepEqual(h.readHcCalls(), []);
});

test("Antigravity quota comes from the CLI without a running footer", async t => {
  const h = makeHarness();
  t.after(h.cleanup);
  const { PARSE } = await import("../../core/providers.js");
  const reply = { status: "SUCCESS", response: "Gemini Models\t Weekly Limit Remaining\t 42%\t 2027-01-01T00:00:00Z\n Claude and GPT models\t Five Hour Limit Remaining\t 100%\t\n" };
  fs.writeFileSync(path.join(h.dir, "agy"), `#!/bin/sh\n[ "$*" = "usage --json" ] || exit 1\nprintf '%s' '${JSON.stringify(reply)}'\n`, { mode: 0o755 });
  const result = JSON.parse(h.run(["usage", "antigravity"]));
  assert.ok(result.usage);
  assert.deepEqual(PARSE.antigravity(result.usage).map(w => [w.id, w.used, w.resets]),
    [["gemini-weekly", 58, Date.parse("2027-01-01T00:00:00Z")], ["3p-5h", 0, null]]);
  reply.response = "Gemini Models\t Weekly Limit Remaining\t 120%\t bad timestamp";
  fs.writeFileSync(path.join(h.dir, "agy"), `#!/bin/sh\nprintf '%s' '${JSON.stringify(reply)}'\n`);
  assert.match(JSON.parse(h.run(["usage", "antigravity"])).error, /Unrecognized/);
});

test("Antigravity prefers precise quota buckets to the rounded display table", async t => {
  const h = makeHarness();
  t.after(h.cleanup);
  const { PARSE } = await import("../../core/providers.js");
  const groups = [
    { name: "Gemini Models", buckets: [
      { id: "gemini-weekly", window: "weekly", remaining_fraction: 0.5492262244224548, reset_time: "2027-01-02T22:00:10Z" },
      { id: "gemini-5h", window: "5h", remaining_fraction: 0.9434542059898376, reset_time: "2026-12-29T22:22:50Z" },
    ] },
    { name: "Claude and GPT models", buckets: [
      { id: "3p-weekly", window: "weekly", remaining_fraction: 1 },
      { id: "3p-5h", window: "5h", remaining_fraction: 1 },
    ] },
  ];
  const reply = { status: "SUCCESS", command: { name: "usage", data: { groups } },
    response: "Gemini Models\tWeekly Limit Remaining\t55%\t2027-01-02T22:00:10Z\nGemini Models\tFive Hour Limit Remaining\t94%\t2026-12-29T22:22:50Z\nClaude and GPT models\tWeekly Limit Remaining\t100%\t\nClaude and GPT models\tFive Hour Limit Remaining\t100%\t\n" };
  const run = () => {
    fs.writeFileSync(path.join(h.dir, "agy"), `#!/bin/sh\nprintf '%s' '${JSON.stringify(reply)}'\n`, { mode: 0o755 });
    return JSON.parse(h.run(["usage", "antigravity"]));
  };
  const { usage } = run();
  assert.deepEqual(PARSE.antigravity(usage).map(w => [w.id, w.used, w.resets]), [
    ["gemini-5h", 5.7, Date.parse("2026-12-29T22:22:50Z")],
    ["gemini-weekly", 45.1, Date.parse("2027-01-02T22:00:10Z")],
    ["3p-5h", 0, null], ["3p-weekly", 0, null],
  ]);
  delete reply.response;
  assert.deepEqual(run().usage, usage);
  groups[0].buckets[0].remaining_fraction = 0;
  groups[0].buckets[1].remaining_fraction = 1.2;
  groups[1].buckets = [];
  assert.deepEqual(PARSE.antigravity(run().usage).map(w => w.used), [100]);
  reply.status = "ERROR";
  assert.ok(run().error);
});

test("OpenCode updates session and activity together without replaying activity on a usage change", t => {
  const h = makeHarness();
  t.after(h.cleanup);
  const session = { model: "demo", model_id: "demo-id", tokens: 100, size: 1000, thinking: true, cache: 50 };
  const send = (session, events) => h.run(["hook", "opencode", "session.updated"], JSON.stringify({ session, events }));
  send(session, [{ type: "session.started" }, { type: "turn.started" }]);
  assert.equal(h.readHcCalls().length, 1);
  assert.equal(h.lastActivityLabel().phase, "working");
  const first = h.readHcCalls()[0];
  assert.ok(first.some(arg => arg.startsWith("shepherd.session=") && arg.includes('"ctx":10')));
  send({ ...session, tokens: 200 }, []);
  const second = h.readHcCalls()[1];
  assert.equal(second.length, 3);
  assert.match(second[2], /^shepherd.session=.*"ctx":20/);
  assert.equal(h.run(["event", "list"]).trim().split("\n").length, 2);
  send(null, []);
  assert.deepEqual(h.readHcCalls()[2], ["label", "t42", "shepherd.session="]);
});
