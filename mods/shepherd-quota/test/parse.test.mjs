// Run: node --test mods/shepherd-quota/test/*.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { PARSE, parseClaude, parseCodex, windowsOf } from "../parse.js";

const HOUR = 3600 * 1000;
const shape = (windows) => windows.map((w) => [w.label, w.short, w.used, w.span]);
const codexWindow = (used, seconds) => ({ used_percent: used, limit_window_seconds: seconds, reset_at: 1797779231 });

// Codex 0.177 on a plan with only a weekly limit: the week is the primary window.
test("Codex with only a weekly window shows no 5h", () => {
  const windows = parseCodex({ rate_limit: { primary_window: codexWindow(1, 604800), secondary_window: null } });
  assert.deepEqual(shape(windows), [["7d", "7d", 1, 168 * HOUR]]);
});

test("Codex 5h and weekly windows are named by their length, shortest first", () => {
  const windows = parseCodex({ rate_limit: { primary_window: codexWindow(88, 604800), secondary_window: codexWindow(83, 18000) } });
  assert.deepEqual(shape(windows), [["5h", "5h", 83, 5 * HOUR], ["7d", "7d", 88, 168 * HOUR]]);
});

test("Codex windows it does not report are left out", () => {
  assert.deepEqual(parseCodex({ rate_limit: {} }), []);
  assert.deepEqual(parseCodex({ rate_limit: { primary_window: { used_percent: 4 } } }), []);
});

test("Claude shows only the windows it reports", () => {
  assert.deepEqual(shape(parseClaude({ seven_day: { utilization: 9, resets_at: 1797544800 } })), [["7d", "7d", 9, 168 * HOUR]]);
  assert.deepEqual(parseClaude({}), []);
});

test("Claude's 5h, 7d and model windows keep their order", () => {
  const usage = { limits: [
    { kind: "weekly_fable", percent: 30, resets_at: 1797544800, scope: "claude-fable" },
    { kind: "weekly_all", percent: 9, resets_at: 1797544800 },
    { kind: "session", percent: 17, resets_at: 1797190200 },
  ] };
  assert.deepEqual(shape(parseClaude(usage)), [["5h", "5h", 17, 5 * HOUR], ["7d", "7d", 9, 168 * HOUR], ["Fable", null, 30, 168 * HOUR]]);
  assert.deepEqual(shape(parseClaude({ limits: [usage.limits[0]] })), [["Fable", null, 30, 168 * HOUR]]);
});

test("an entry saved before windows were a list keeps only the windows it had", () => {
  assert.deepEqual(shape(windowsOf({ five_hour: null, seven_day: { used: 9, resets: null } })), [["7d", "7d", 9, 168 * HOUR]]);
  assert.deepEqual(windowsOf({}), []);
});

test("OpenCode Go shows only the windows it reports", () => {
  const month = { percent: 40, resetsAt: "2027-01-01T00:00:00Z" };
  assert.deepEqual(PARSE.opencode({ usage: { monthly: month } }).map((w) => [w.label, w.short, w.used]), [["Month", "Mo", 40]]);
  assert.deepEqual(PARSE.opencode({ usage: { rolling: { percent: 5 }, weekly: { percent: 20 } } }).map((w) => w.label), ["5h", "7d"]);
  assert.deepEqual(PARSE.opencode({}), []);
});
