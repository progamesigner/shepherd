// Run: node --test test/*.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, chmodSync, existsSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const BIN = fileURLToPath(new URL("../bin/shepherd", import.meta.url));

// The shepherd.quota label shepherd report writes for one status line, through a stand-in hc.
function quotaLabel(line, oauthAccount) {
  const dir = mkdtempSync(join(tmpdir(), "shepherd-report-"));
  if (oauthAccount) writeFileSync(join(dir, ".claude.json"), JSON.stringify({ oauthAccount }));
  writeFileSync(join(dir, "hc"), `#!/bin/sh\nfor a in "$@"; do printf '%s\\n' "$a"; done > "${dir}/labels"\n`);
  chmodSync(join(dir, "hc"), 0o755);
  const env = { PATH: `${dir}:${process.env.PATH}`, HOME: dir, XDG_CACHE_HOME: join(dir, "cache"), HC_TERMINAL_ID: "t0" };
  execFileSync(BIN, ["report"], { input: JSON.stringify(line), env });
  if (!existsSync(join(dir, "labels"))) return null;
  const label = readFileSync(join(dir, "labels"), "utf8").split("\n").find((l) => l.startsWith("shepherd.quota="));
  return label ? JSON.parse(label.slice("shepherd.quota=".length)) : null;
}

test("a missing 5h window is left out of the label, not written empty", () => {
  const q = quotaLabel({ rate_limits: { seven_day: { used_percentage: 9, resets_at: 1797544800 } } });
  assert.equal(q.provider, "claude");
  assert.deepEqual(q.seven_day, { used: 9, resets: 1797544800 });
  assert.ok(!("five_hour" in q), JSON.stringify(q));
});

test("both windows are written when both are reported", () => {
  const q = quotaLabel({ rate_limits: { five_hour: { used_percentage: 17, resets_at: 1797190200 }, seven_day: { used_percentage: 9, resets_at: 1797544800 } } });
  assert.deepEqual([q.five_hour, q.seven_day], [{ used: 17, resets: 1797190200 }, { used: 9, resets: 1797544800 }]);
});

test("no label when neither window has a number", () => {
  assert.equal(quotaLabel({ rate_limits: { five_hour: {}, seven_day: null } }), null);
});

test("Claude reports its configured tier without duplicating it in account details", () => {
  const q = quotaLabel({ plan_type: "max", rate_limits: { five_hour: { used_percentage: 2 } } },
    { accountUuid: "a", organizationRateLimitTier: "default_claude_max_20x" });
  assert.equal(q.plan, "default_claude_max_20x");
  assert.equal(q.account.id, "a");
  assert.ok(!("tier" in q.account));
});

test("Claude retains the organization and seat separately from the limit tier", () => {
  const q = quotaLabel({ rate_limits: { five_hour: { used_percentage: 7 } } },
    { organizationType: "claude_team", seatTier: "team_tier_1", organizationRateLimitTier: "default_raven" });
  assert.equal(q.account.organizationType, "claude_team");
  assert.equal(q.account.seatTier, "team_tier_1");
});

test("a repeated report is silent until the freshness limit, even with quotes and newlines", () => {
  const dir = mkdtempSync(join(tmpdir(), "shepherd repeated "));
  const env = { PATH: dir + ":" + process.env.PATH, HOME: dir, HC_TERMINAL_ID: "t1", HC_SCOPE: "a/b" };
  writeFileSync(join(dir, "hc"), '#!/bin/sh\nprintf "%s\\n" "$3" >> "$HOME/labels"\n', { mode: 0o755 });
  const input = JSON.stringify({ model: { display_name: 'Example | "A"\n(Medium)' }, context_window: { used_percentage: 42.3 } }, null, 2);
  const send = () => execFileSync(BIN, ["report"], { input, env });
  send();
  send();
  const lines = () => readFileSync(join(dir, "labels"), "utf8").trim().split("\n");
  assert.equal(lines().length, 1);
  assert.equal(JSON.parse(lines()[0].slice("shepherd.session=".length)).ctx, 42);
  const old = new Date(Date.now() - 301000);
  utimesSync(join(dir, ".cache/shepherd/report-a_b-t1"), old, old);
  send();
  assert.equal(lines().length, 2);
});
