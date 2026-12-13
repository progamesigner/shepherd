// Run: node --test mods/shepherd-quota/test/*.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseClaude, parseCodex } from "../parse.js";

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

test("Claude keeps 5h and 7d, even when unknown", () => {
  assert.deepEqual(shape(parseClaude({ seven_day: { utilization: 9, resets_at: 1797544800 } })),
    [["5h", "5h", null, 5 * HOUR], ["7d", "7d", 9, 168 * HOUR]]);
});
