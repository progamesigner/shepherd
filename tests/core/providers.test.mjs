import test from "node:test";
import assert from "node:assert/strict";
import { parseClaude, parseCodex, parseOpenCode, windowsOf, planName, bucketWindows } from "../../core/providers.js";

test("Codex windows are named by length, shortest first, omitting missing windows", () => {
  const weeklyOnly = parseCodex({
    rate_limit: { primary_window: { used_percent: 25, limit_window_seconds: 7 * 86400, reset_at: 1800000000 } },
  });
  assert.deepEqual(weeklyOnly.map(w => w.label), ["7d"]);

  const both = parseCodex({
    rate_limit: {
      primary_window: { used_percent: 40, limit_window_seconds: 7 * 86400, reset_at: 1800000000 },
      secondary_window: { used_percent: 10, limit_window_seconds: 5 * 3600, reset_at: 1800000000 },
    },
  });
  assert.deepEqual(both.map(w => w.label), ["5h", "7d"]);
});

test("Claude windows keep 5h, 7d, and per-model order and omit unreported ones", () => {
  const w = parseClaude({
    five_hour: { utilization: 15, resets_at: 1800000000 },
    seven_day: { utilization: 35, resets_at: 1800500000 },
    seven_day_opus: { utilization: 50, resets_at: 1800500000 },
  });
  assert.deepEqual(w.map(x => x.label), ["5h", "7d", "Opus"]);

  const legacy = windowsOf({ five_hour: { used: 20, resets: 1800000000 } });
  assert.deepEqual(legacy.map(x => x.label), ["5h"]);
});

test("OpenCode Go reports only present windows", () => {
  const w = parseOpenCode({ usage: { rolling: { percent: 12, resetsAt: "2026-12-17T12:00:00Z" } } });
  assert.deepEqual(w.map(x => x.label), ["5h"]);
});

test("Antigravity bucketWindows orders Gemini first and shortest period first", () => {
  const w = bucketWindows([
    { id: "3p-weekly", used: 10 },
    { id: "gemini-weekly", used: 40 },
    { id: "gemini-5h", used: 20 },
  ]);
  assert.deepEqual(w.map(x => x.label), ["Gemini 5h", "Gemini 7d", "3P"]);
});

test("planName normalizes provider plans and team seats", () => {
  assert.equal(planName("claude", "default_claude_max_20x"), "Claude Ultra");
  assert.equal(planName("claude", "max", { organizationType: "claude_team", seatTier: "team_tier_1" }), "Claude Team (Premium)");
  assert.equal(planName("codex", "pro"), "ChatGPT Pro 200");
  assert.equal(planName("copilot", "copilot_individual_pro"), "GitHub Copilot Pro+");
  assert.equal(planName("antigravity", "Custom Tier"), "Custom Tier");
});
