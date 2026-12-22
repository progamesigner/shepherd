import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

const CLI = path.resolve("cli/shepherd.mjs");

function runReportWithStub(input, { claudeJson = null } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "shepherd-report-test-"));
  const log = path.join(dir, "hc.log");
  const hc = path.join(dir, "hc");
  fs.writeFileSync(hc, `#!/bin/sh\nprintf '%s\\n' "$@" >> "${log}"\nprintf -- '---\\n' >> "${log}"\n`, { mode: 0o755 });
  if (claudeJson) fs.writeFileSync(path.join(dir, ".claude.json"), JSON.stringify(claudeJson));
  const env = {
    ...process.env,
    HOME: dir,
    XDG_CACHE_HOME: path.join(dir, "cache"),
    PATH: `${dir}:${process.env.PATH}`,
    HC_TERMINAL_ID: "t9",
  };
  const invoke = payload => execFileSync(process.execPath, [CLI, "report"], { input: payload, env, encoding: "utf8" });
  invoke(typeof input === "string" ? input : JSON.stringify(input));
  const readCalls = () => {
    if (!fs.existsSync(log)) return [];
    return fs.readFileSync(log, "utf8").split("---\n").filter(Boolean).map(chunk => chunk.trim().split("\n"));
  };
  return { dir, env, invoke, readCalls, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

test("missing 5h window is omitted and both windows are written when present", () => {
  const r1 = runReportWithStub({ model: { display_name: "Claude" }, rate_limits: { seven_day: { used_percentage: 40 } } });
  try {
    const args = r1.readCalls()[0];
    const quotaArg = args.find(a => a.startsWith("shepherd.quota="));
    const q = JSON.parse(quotaArg.slice("shepherd.quota=".length));
    assert.equal("five_hour" in q, false);
    assert.equal(q.seven_day.used, 40);
  } finally { r1.cleanup(); }

  const r2 = runReportWithStub({ model: { display_name: "Claude" }, rate_limits: { five_hour: { used_percentage: 10 }, seven_day: { used_percentage: 20 } } });
  try {
    const args = r2.readCalls()[0];
    const q = JSON.parse(args.find(a => a.startsWith("shepherd.quota=")).slice("shepherd.quota=".length));
    assert.equal(q.five_hour.used, 10);
    assert.equal(q.seven_day.used, 20);
  } finally { r2.cleanup(); }

  const r3 = runReportWithStub({ model: { display_name: "Claude" }, rate_limits: {} });
  try {
    const args = r3.readCalls()[0];
    assert.equal(args.some(a => a.startsWith("shepherd.quota=")), false);
  } finally { r3.cleanup(); }
});

test("Claude account retains organization and seat separately from tier and deduplicates repeated reports", () => {
  const r = runReportWithStub(
    { model: { display_name: "Gemini 4 Neon (Medium)" }, context_window: { used_percentage: 25 }, rate_limits: { five_hour: { used_percentage: 12 } } },
    { claudeJson: { oauthAccount: { accountUuid: "u1", organizationName: "Acme", seatTier: "team_standard", organizationRateLimitTier: "default_claude_max_20x" } } },
  );
  try {
    const calls1 = r.readCalls();
    assert.equal(calls1.length, 1);
    const s = JSON.parse(calls1[0].find(a => a.startsWith("shepherd.session=")).slice("shepherd.session=".length));
    assert.equal(s.model, "Gemini 4 Neon");
    assert.equal(s.effort, "medium");
    const q = JSON.parse(calls1[0].find(a => a.startsWith("shepherd.quota=")).slice("shepherd.quota=".length));
    assert.equal(q.plan, "default_claude_max_20x");
    assert.equal("tier" in q.account, false);
    assert.equal(q.account.org, "Acme");
    assert.equal(q.account.seatTier, "team_standard");

    // Repeated identical report is deduplicated within 5 minutes.
    r.invoke(JSON.stringify({ model: { display_name: "Gemini 4 Neon (Medium)" }, context_window: { used_percentage: 25 }, rate_limits: { five_hour: { used_percentage: 12 } } }));
    assert.equal(r.readCalls().length, 1);
  } finally { r.cleanup(); }
});

test("quota time follows the last API response, not status line redraws", () => {
  const payload = (clock, rate, used = 25) => JSON.stringify({
    model: { display_name: "Claude" }, context_window: { used_percentage: used }, cost: { total_api_duration_ms: clock }, rate_limits: rate,
  });
  const both = { five_hour: { used_percentage: 12 }, seven_day: { used_percentage: 43 } };
  const r = runReportWithStub(payload(1000, both));
  const quotas = () => r.readCalls().map(args => JSON.parse(args.find(a => a.startsWith("shepherd.quota=")).slice("shepherd.quota=".length)));
  const cache = path.join(r.dir, "cache", "shepherd");
  const stateFile = path.join(cache, fs.readdirSync(cache).find(f => f.startsWith("report-")));
  const age = seconds => {
    const s = JSON.parse(fs.readFileSync(stateFile, "utf8"));
    fs.writeFileSync(stateFile, JSON.stringify({ ...s, at: s.at - seconds, written: s.written - seconds }));
    return s.at - seconds;
  };
  try {
    const first = age(400);
    r.invoke(payload(1000, both));
    assert.equal(quotas().at(-1).at, first, "an idle rewrite keeps the original time");

    r.invoke(payload(1000, { seven_day: both.seven_day }));
    assert.equal(quotas().at(-1).at, first, "an expired window dropping out is not a new reading");

    const before = Math.floor(Date.now() / 1000);
    r.invoke(payload(2000, { seven_day: both.seven_day }));
    const count = quotas().length;
    const seen = JSON.parse(fs.readFileSync(stateFile, "utf8")).at;
    assert.ok(seen >= before, "a deduplicated response still records its time");

    const response = age(400);
    r.invoke(payload(2000, { seven_day: both.seven_day }));
    assert.equal(quotas().length, count + 1);
    assert.equal(quotas().at(-1).at, response);

    r.invoke(payload(3000, both, 30));
    assert.ok(quotas().at(-1).at >= before, "a new response with the same usage is a new reading");
  } finally { r.cleanup(); }
});

test("limits shown before a session's first API response are not reported", () => {
  const r = runReportWithStub({ model: { display_name: "Claude" }, cost: { total_api_duration_ms: 0 }, rate_limits: { seven_day: { used_percentage: 43 } } });
  try {
    assert.equal(r.readCalls()[0].some(a => a.startsWith("shepherd.quota=")), false);
  } finally { r.cleanup(); }
});
