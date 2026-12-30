import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { hookLabels } from "../../cli/hook-session.mjs";

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "shepherd-session-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const env = { HOME: dir, XDG_CACHE_HOME: dir, HC_TERMINAL_ID: "t1" };
  const file = path.join(dir, "test.jsonl");
  const append = record => fs.appendFileSync(file, JSON.stringify(record) + "\n");
  function session(source, data = {}) {
    const args = hookLabels(source, "Stop", { transcript_path: file, ...data }, env);
    const label = args.find(s => s.startsWith("shepherd.session="));
    return label ? JSON.parse(label.slice("shepherd.session=".length) || "null") : null;
  }
  return { dir, env, file, append, session };
}

test("Codex finds turn settings before long tool output and reads only appended bytes", t => {
  const { file, append, session } = fixture(t);
  append({ type: "turn_context", payload: { model: "demo", effort: "low" } });
  append({ type: "response_item", payload: "x".repeat(2 ** 21) });
  append({ type: "event_msg", payload: { type: "token_count", info: {
    model_context_window: 200000, last_token_usage: { total_tokens: 12000 },
  } } });
  const first = session("codex");
  assert.equal(first.effort, "low");
  assert.equal(first.ctx, 0);
  const read = fs.readSync;
  let bytes = 0;
  t.mock.method(fs, "readSync", (...args) => {
    const n = read(...args);
    if (args[4] != null) bytes += n;
    return n;
  });
  assert.deepEqual(session("codex"), first);
  assert.equal(bytes, 0);
  const before = fs.statSync(file).size;
  append({ type: "turn_context", payload: { model: "demo", effort: "medium" } });
  assert.equal(session("codex").effort, "medium");
  assert.equal(bytes, fs.statSync(file).size - before);
});

test("Claude ignores sidechains and clears old usage on compaction or model switch", t => {
  const { append, session, file } = fixture(t);
  const data = { model: "claude", effort: { level: "low" }, context_window: { context_window_size: 200 } };
  assert.equal(session("claude", data).effort, "low");
  fs.writeFileSync(file, "broken\n");
  append({ type: "assistant", message: { model: "claude", usage: { input_tokens: 80, cache_read_input_tokens: 0 } } });
  append({ type: "assistant", isSidechain: true, message: { model: "other", usage: { input_tokens: 1 } } });
  assert.equal(session("claude", data).ctx, 40);
  assert.equal(session("claude", data).cache, 0);
  assert.equal(session("claude", { model: "new" }).tokens, null);
  append({ type: "system", subtype: "compact_boundary" });
  assert.equal(session("claude", data).tokens, null);
});

test("context keeps the transcript reading time without refreshing it on unrelated hooks", t => {
  const { append, session } = fixture(t);
  const timestamp = "2026-12-30T01:00:00Z";
  append({ type: "assistant", timestamp, message: { model: "demo", usage: { input_tokens: 80 } } });
  const data = { context_window: { context_window_size: 200 } };
  assert.equal(session("claude", data).ctx_at, Date.parse(timestamp));
  assert.equal(session("claude", data).ctx_at, Date.parse(timestamp));
  append({ type: "assistant", message: { model: "demo", usage: { input_tokens: 90 } } });
  assert.equal(session("claude", data).ctx_at, null);
});

test("Copilot reads only the main agent and refuses paths outside the session directory", t => {
  const { file, dir, session } = fixture(t);
  const folder = path.join(dir, ".copilot/session-state/abc");
  fs.mkdirSync(folder, { recursive: true });
  const row = { type: "session.usage_record", data: { usage: { model: "main", inputTokens: 6 } } };
  fs.writeFileSync(file, JSON.stringify(row) + "\n");
  fs.copyFileSync(file, path.join(dir, "events.jsonl"));
  fs.writeFileSync(path.join(folder, "events.jsonl"), [row, { ...row, agentId: "child",
    data: { usage: { model: "child", inputTokens: 14 } } }].map(r => JSON.stringify(r)).join("\n") + "\n");
  assert.equal(session("copilot", { session_id: "abc" }).tokens, 6);
  assert.equal(session("copilot", { sessionId: "../.." }), null);
  assert.equal(session("opencode"), null);
  assert.equal(session("antigravity", { rootConversationId: "parent", conversationId: "child" }), null);
});

test("a hook can name the model after the last turn context has fallen outside the read limit", t => {
  const { append, session } = fixture(t);
  append({ type: "event_msg", payload: { type: "token_count", info: {
    model_context_window: 212000, last_token_usage: { total_tokens: 112000 },
  } } });
  const result = session("codex", { model: "demo" });
  assert.equal(result.ctx, 50);
  assert.equal(result.cache, null);
  assert.equal(result.effort, null);
});

test("Claude uses observed speed and thinking unless explicit switches override them", t => {
  const { append, session, dir } = fixture(t);
  const reply = (speed, thinking_tokens) => append({ type: "assistant", message: {
    model: "demo", usage: { speed, output_tokens_details: { thinking_tokens } },
  } });
  reply("fast", 21);
  const first = session("claude");
  assert.equal(first.fast, true);
  assert.equal(first.thinking, true);
  const off = session("claude", { fast_mode: false, thinking: { enabled: false } });
  assert.equal(off.fast, false);
  assert.equal(off.thinking, false);
  assert.equal(session("claude", { model: "other" }).fast, false);
  reply("standard", 0);
  assert.equal(session("claude").fast, false);
  assert.equal(session("claude").thinking, false);
  append({ type: "assistant", message: { model: "demo", usage: {},
    content: [{ type: "thinking", thinking: "private-marker" }] } });
  assert.equal(session("claude").thinking, true);
  const cache = path.join(dir, "shepherd", "events", "default-t1.state.json.cursor");
  assert.doesNotMatch(fs.readFileSync(cache, "utf8"), /private-marker/);
});

test("Codex service tier and latest reasoning usage do not depend on effort", t => {
  const { append, session } = fixture(t);
  for (const [service_tier, expected] of [["fast", true], ["priority", true], ["default", false], [undefined, false]]) {
    append({ type: "turn_context", payload: { model: "demo", effort: "high", service_tier } });
    append({ type: "event_msg", payload: { type: "token_count", info: {
      last_token_usage: { total_tokens: 35000, reasoning_output_tokens: expected ? 2 : 0 },
      total_token_usage: { reasoning_output_tokens: 500 },
    } } });
    const result = session("codex");
    assert.equal(result.fast, expected);
    assert.equal(result.thinking, expected);
  }
});

test("Copilot and Antigravity report thinking presence without sending text", t => {
  const { dir, append, session } = fixture(t);
  const folder = path.join(dir, ".copilot/session-state/demo");
  fs.mkdirSync(folder, { recursive: true });
  const usage = { model: "demo", reasoningTokens: 10 };
  fs.writeFileSync(path.join(folder, "events.jsonl"), JSON.stringify({ type: "session.usage_record", data: { usage } }) + "\n");
  assert.equal(session("copilot", { sessionId: "demo" }).thinking, true);
  append({ type: "PLANNER_RESPONSE", model: "demo", thinking: "private-marker" });
  const result = session("antigravity");
  assert.equal(result.thinking, true);
  assert.doesNotMatch(JSON.stringify(result), /private-marker/);
  append({ type: "PLANNER_RESPONSE", model: "demo", thinking: "" });
  assert.equal(session("antigravity").thinking, false);
});

test("hooks keep mode fields and leave PR data to Git", t => {
  const { session } = fixture(t);
  const result = session("claude", { model: "demo", fast_mode: true, thinking: { enabled: true },
    pr: { number: 42, url: "https://example.com/pr/42", review_state: "approved", kind: "pr" } });
  assert.equal(result.fast, true);
  assert.equal(result.thinking, true);
  assert.ok(!Object.hasOwn(result, "pr"));
});

test("only forward an explicit compaction limit within the current window", t => {
  const { append, session } = fixture(t);
  append({ type: "assistant", message: { model: "demo", usage: { input_tokens: 40 } } });
  const read = limit => session("claude", { context_window: { context_window_size: 200, compact_at: limit } });
  assert.equal(read(160).compact_at, 160);
  for (const limit of [0, -1, 250, "160", undefined]) assert.equal(read(limit).compact_at, undefined);
});
