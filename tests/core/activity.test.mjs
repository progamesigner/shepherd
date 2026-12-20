import test from "node:test";
import assert from "node:assert/strict";
import { activity, LABELS } from "../../core/protocol.js";
import {
  normalizeTool,
  normalizeEvent,
  initialActivity,
  reduceActivity,
  reduceAll,
  summarizeActivity,
  extractEvidence,
  detectLeaseConflict,
  resolveChoice,
} from "../../core/activity.js";

test("normalizeTool maps heterogeneous agent tool names and inputs to canonical kinds", () => {
  const cases = [
    ["run_command", { CommandLine: "npm test", toolSummary: "Run unit tests" }, "exec", null, "Run unit tests", false],
    ["Bash", { command: "git status" }, "exec", null, "git status", false],
    ["replace_file_content", { TargetFile: "core/protocol.js" }, "edit", "core/protocol.js", "core/protocol.js", true],
    ["str_replace_editor", { path: "cli/emit.mjs" }, "edit", "cli/emit.mjs", "cli/emit.mjs", true],
    ["edit_file", { Path: "/repo/core/activity.js" }, "edit", "/repo/core/activity.js", "/repo/core/activity.js", true],
    ["read_file", { Path: "/repo/VERSION" }, "read", "/repo/VERSION", "/repo/VERSION", false],
    ["view_file", { AbsolutePath: "/repo/README.md" }, "read", "/repo/README.md", "/repo/README.md", false],
    ["grep_search", { Query: "LABELS" }, "search", null, "LABELS", false],
    ["invoke_subagent", { description: "Audit core" }, "delegate", null, "Audit core", false],
  ];
  for (const [name, input, kind, filePath, summary, isWrite] of cases) {
    const t = normalizeTool(name, input);
    assert.equal(t.kind, kind);
    assert.equal(t.path, filePath);
    assert.equal(t.summary, summary);
    assert.equal(t.isWrite, isWrite);
  }
});

test("reducer tracks full turn lifecycle, attention blocking, failures, and Shepherd summary", () => {
  const stream = [
    { type: "session.started", agent: "claude", caps: { respond_attention: "pty_keys", send_prompt: "pty", cancel_turn: "pty" }, at: 1000 },
    { type: "turn.started", prompt: "Fix protocol", at: 1100 },
    { type: "tool.started", id: "u1", name: "Edit", input: { file_path: "core/protocol.js" }, at: 1200 },
    { type: "attention.requested", id: "p1", kind: "permission", prompt: "Allow git push?", choices: ["Allow", "Deny"], risk: "high", at: 1300 },
  ];

  const blocked = reduceAll(stream);
  assert.equal(blocked.phase, "blocked");
  assert.equal(blocked.turn, 1);
  assert.equal(blocked.attention.id, "p1");
  assert.equal(blocked.attention.risk, "high");
  assert.deepEqual(blocked.attention.choices, [{ id: "1", label: "Allow" }, { id: "2", label: "Deny" }]);
  assert.equal(summarizeActivity(blocked), "Blocked: Allow git push?");

  // Reading through core/protocol.js works directly on terminal labels.
  const term = { labels: { [LABELS.activity]: JSON.stringify(blocked) } };
  assert.deepEqual(activity(term), blocked);

  const resumed = reduceAll([
    { type: "attention.resolved", id: "p1", choice: "1", at: 1400 },
    { type: "tool.completed", id: "u1", name: "Edit", ok: true, at: 1500 },
    { type: "turn.completed", reason: "done", at: 1600 },
  ], blocked);
  assert.equal(resumed.phase, "idle");
  assert.equal(resumed.tool, null);
  assert.equal(resumed.attention, null);
  assert.deepEqual(resumed.touched, ["core/protocol.js"]);
});

test("replay invariant and bounded snapshot size hold under 1,000 noisy events", () => {
  const events = [{ type: "session.started", agent: "codex", at: 1 }];
  for (let i = 0; i < 1000; i++) {
    const t = 10 + i * 10;
    if (i % 50 === 0) events.push({ type: "turn.started", prompt: `Turn ${i}\nwith\tcontrol\u0007chars`, at: t });
    else if (i % 3 === 0) events.push({ type: "tool.started", id: `t${i}`, name: "Edit", input: { file_path: `src/module-${i % 40}/very/deep/file-${i}.js` }, at: t });
    else if (i % 3 === 1) events.push({ type: "tool.completed", id: `t${i - 1}`, name: "Edit", ok: i % 9 !== 0, summary: "X".repeat(300), at: t });
    else events.push({ type: "check.reported", name: `test-${i}`, ok: i % 4 !== 0, summary: "Y".repeat(300), at: t });
  }

  let incremental = initialActivity();
  for (const e of events) incremental = reduceActivity(incremental, e);
  const replayed = reduceAll(events);

  assert.deepEqual(incremental, replayed);
  assert.equal(incremental.seq, events.length);
  assert.ok(incremental.touched.length <= 12);
  assert.ok(incremental.checks.length <= 5);
  const serialized = JSON.stringify(incremental);
  assert.ok(serialized.length < 2048, `snapshot too large: ${serialized.length} bytes`);
  assert.equal(/[\u0000-\u001f]/.test(serialized), false);
});

test("Maestro consumer detects lease conflicts, extracts passive evidence, and flags stuck loops", () => {
  const events = [
    { type: "turn.started", at: 100 },
    { type: "tool.started", id: "1", name: "Edit", input: { file_path: "core/protocol.js" }, at: 110 },
    { type: "tool.completed", id: "1", name: "Edit", ok: true, at: 120 },
    { type: "tool.started", id: "2", name: "Edit", input: { file_path: "cli/report.mjs" }, at: 130 },
    { type: "tool.completed", id: "2", name: "Edit", ok: true, at: 140 },
    { type: "check.reported", name: "node --test", ok: false, summary: "1 failed", at: 150 },
    { type: "check.reported", name: "node --test", ok: false, summary: "1 failed", at: 160 },
    { type: "check.reported", name: "node --test", ok: false, summary: "1 failed", at: 170 },
  ];

  const state = reduceAll(events);
  // Real-time lease check catches cli/report.mjs outside leased core/protocol.js.
  assert.deepEqual(detectLeaseConflict(state, ["core/protocol.js"]), ["cli/report.mjs"]);
  // Failure streak surfaces stuck loop to Maestro hub.
  assert.equal(state.streak, 3);
  // Passive evidence requires zero manual baton task done payload from the agent.
  const evidence = extractEvidence(events);
  assert.equal(evidence.turns, 1);
  assert.equal(evidence.toolCount, 2);
  assert.deepEqual(evidence.files, ["core/protocol.js", "cli/report.mjs"]);
  assert.equal(evidence.failedChecks, 3);
});

test("normalizeEvent rejects unknown event types cleanly", () => {
  assert.equal(normalizeEvent({ type: "unknown.event" }), null);
  assert.equal(normalizeEvent(null), null);
});

test("resolveChoice matches choice by id, label, index, and preserves explicit keys", () => {
  const att = {
    id: "p1",
    choices: [
      { id: "allow", label: "Allow once", keys: ["y", "enter"] },
      { id: "deny", label: "Deny" },
    ],
  };
  assert.deepEqual(resolveChoice(att, "allow"), { id: "allow", label: "Allow once", keys: ["y", "enter"] });
  assert.deepEqual(resolveChoice(att, "deny"), { id: "deny", label: "Deny", keys: ["2"] });
  assert.deepEqual(resolveChoice(att, "1"), { id: "allow", label: "Allow once", keys: ["y", "enter"] });
  assert.deepEqual(resolveChoice(att, "Allow once"), { id: "allow", label: "Allow once", keys: ["y", "enter"] });
  assert.deepEqual(resolveChoice(att, "esc"), { id: "esc", label: "esc", keys: ["esc"] });
});
