import { test } from "node:test";
import assert from "node:assert/strict";
import { mockHost, clicks, elements } from "../../../test-support/host.mjs";
import * as parse from "../parse.js";

// Render the real mod with a tiny host that records text, button clicks and requests.
const data = new Map(), calls = [], tasks = [];
let all = false, fail = false, lines = [], programs = [];
export { View } from "../../../test-support/host.mjs";
export const props = () => ({ all }), window = () => true, theme = () => ({});
export const shared = k => data.get(k), setShared = (k, v) => data.set(k, v);
export const agents = () => programs, terminals = agents, panes = () => [], machines = panes, spaces = panes;
export const focused = () => null, layout = focused, updates = focused, run = focused;
export const home = focused, closeOverlay = focused, appHome = () => "/app";
const files = new Set(), overlays = [];
export const exists = async path => files.has(path), openOverlay = opts => overlays.push(opts);
export async function exec(_, args, { on }) {
  const provider = args.at(-1);
  calls.push(on ? on + "/" + provider : provider);
  if (fail) throw Error("offline");
  if (provider === "copilot") return { stdout: JSON.stringify({ usage: {
    login: "dev", copilot_plan: "individual", quota_snapshots: { premium_interactions: { percent_remaining: 62 } },
  } }) };
  if (provider === "opencode") return { stdout: JSON.stringify({ account: { id: "dev" },
    usage: { usage: { monthly: { percent: 76 } } },
  }) };
  return { stdout: JSON.stringify({ account: { id: "me", tier: "default_claude_max_20x" }, usage: {
    plan_type: "max", five_hour: { utilization: 12, resets_at: Date.now() + 4 * 3600000 },
  } }) };
}
export const { div, h_flex, v_flex, svg, image } = elements(value => lines.push(value));
const hooks = mockHost(import.meta.url, "fs/promises");
const cx = { timer: { every() {} }, focus_handle: () => ({ focus() {} }), notify() {}, spawn: fn => tasks.push(fn(cx)) };
const ready = import("../main.js");

test("first click bypasses a fresh label, joins in-flight work and preserves data on error", async () => {
  const { default: Quota } = await ready;
  hooks.deregister();
  const foot = new Quota(), dialog = new Quota();
  const render = view => { all = view === dialog; lines = []; view.render(cx); };
  programs = [{ address: "t1", app: "claude", labels: { "shepherd.quota": JSON.stringify({
    provider: "claude", account: { id: "me" }, at: Date.now() - 1000, five_hour: { used: 52, resets: Date.now() - 500 },
  }) } }, { address: "t2", app: "agy" }];
  foot.init({}, cx);
  render(foot);
  all = true;
  dialog.init({}, cx);
  render(dialog);
  assert.deepEqual(calls, []);
  const before = lines.slice();
  const refresh = () => { render(dialog); clicks.get("usage-refresh")({}, cx); render(foot); };
  refresh();
  assert.deepEqual(calls, ["claude"]);
  render(dialog);
  assert.ok(lines.includes("Refreshing 0 of 1…"));
  refresh();
  assert.deepEqual(calls, ["claude"]);
  assert.ok(before.includes("Awaiting update"));
  await Promise.all(tasks);
  render(dialog);
  assert.ok(lines.includes("Claude Ultra"));
  assert.ok(lines.includes("88%"));
  assert.ok(!lines.some(s => s.endsWith("% left")));
  assert.equal(shared("shepherd.quota.accounts")[0].plan, "Claude Ultra");
  assert.ok(lines.some(s => s.includes("1 awaiting report")));
  fail = true;
  refresh();
  await Promise.all(tasks);
  render(dialog);
  assert.deepEqual(calls, ["claude", "claude"]);
  assert.ok(lines.includes("88%"));
  assert.ok(lines.some(s => s.includes("1 failed")));
  assert.ok(shared("shepherd.quota.status").failures[0].includes("offline"));
});

test("plan names follow the provider and keep unfamiliar names intact", () => {
  for (const [provider, raw, expected] of [
    ["codex", "prolite", "ChatGPT Pro 100"], ["codex", "pro", "ChatGPT Pro 200"],
    ["codex", "promax", "ChatGPT Pro 500"], ["claude", "pro", "Claude Pro"],
    ["codex", "plus", "ChatGPT Plus"], ["codex", "team", "ChatGPT Business"],
    ["claude", "default_claude_max_5x", "Claude Max"], ["claude", "default_claude_max_20x", "Claude Ultra"],
    ["claude", "max", "Claude Max"], ["claude", "ultra", "Claude Ultra"],
    ["copilot", "individual_pro", "GitHub Copilot Pro+"],
    ["opencode", "go_plus", "OpenCode Go Plus"], ["antigravity", "g1-pro-tier", "Google AI Pro"],
    ["codex", "Future VIP", "Future VIP"], ["codex", null, null],
  ]) assert.equal(parse.planName(provider, raw), expected);
});

test("only fresh risks show a warning and it opens the compact details", async () => {
  const { default: Quota } = await ready;
  all = true;
  data.clear();
  programs = [];
  const dialog = new Quota();
  dialog.init({}, cx);
  const now = Date.now();
  const entry = { key: "codex:a", provider: "codex", plan: "plus", account: { email: "a@example.org", org: "Lab" },
    machines: ["linux"], at: now, windows: [{ id: "5h", label: "5h", used: 95, span: 18000000, resets: now + 3600000 }] };
  const render = () => {
    lines = [];
    clicks.clear();
    setShared("shepherd.quota", { [entry.key]: entry });
    dialog.render(cx);
  };
  render();
  assert.ok(lines.includes("5h 5% left"));
  clicks.get("usage-warning")({}, cx);
  render();
  for (const field of ["Organization", "Lab", "Machines", "linux", "Source"]) assert.ok(lines.includes(field));
  for (const field of ["Account", "Pace", "App"]) assert.ok(!lines.includes(field));
  entry.at -= 31 * 60000;
  render();
  assert.ok(!clicks.has("usage-warning"));
  assert.ok(lines.includes("1 account · 1 stale"));
});

test("a newer quota-only label keeps the same account's plan and seat", async () => {
  const { default: Quota } = await ready;
  data.clear();
  const now = Date.now();
  const saved = (id, tier, seatTier) => ({
    key: "claude:" + id, provider: "claude", account: { id, tier, seatTier }, plan: tier,
    machines: ["host"], at: now - 60000, windows: [],
  });
  setShared("shepherd.quota", {
    personal: saved("personal", "default_claude_max_5x"),
    work: saved("work", "default_raven", "team_tier_1"),
  });
  programs = ["personal", "work"].map(id => ({ address: "host/" + id, app: "claude", labels: {
    "shepherd.quota": JSON.stringify({ provider: "claude", account: { id }, at: now, five_hour: { used: 12 } }),
  } }));
  all = false;
  new Quota().init({}, cx);
  const accounts = shared("shepherd.quota.accounts");
  assert.deepEqual(accounts.map(a => a.plan).sort(), ["Claude Max", "Claude Team (Premium)"]);
  assert.ok(accounts.every(a => a.windows[0].left === 88));
  all = true;
  const dialog = new Quota();
  dialog.init({}, cx);
  lines = [];
  dialog.render(cx);
  assert.ok(lines.includes("Claude Max"));
  assert.ok(lines.includes("Claude Team (Premium)"));
});

test("Claude team seats take precedence over shared limit codes", () => {
  assert.equal(parse.planName("claude", "default_raven"), "Claude Team");
  assert.equal(parse.planName("claude", "default_claude_max_5x",
    { organizationType: "claude_team", seatTier: "team_standard" }), "Claude Team (Standard)");
  assert.equal(parse.planName("claude", "default_raven", { seatTier: "team_tier_1" }), "Claude Team (Premium)");
  assert.equal(parse.planName("claude", "default_unknown"), null);
});

test("Refresh usage queries idle accounts on their last machine only on demand", async () => {
  const { default: Quota } = await ready;
  data.clear();
  programs = [];
  calls.length = 0;
  fail = all = false;
  const store = {};
  for (const provider of ["copilot", "opencode"]) {
    const key = provider + ":dev";
    store[key] = { key, provider, machines: ["remote"], source: "usage endpoint",
      at: Date.now() - 86400000, account: { id: "dev" }, windows: [] };
  }
  setShared("shepherd.quota", store);
  const foot = new Quota();
  foot.init({}, cx);
  foot.render(cx);
  assert.deepEqual(calls, []);
  foot.usage.fallback(cx, true);
  await Promise.all(tasks);
  assert.deepEqual(calls.sort(), ["remote/copilot", "remote/opencode"]);
  assert.equal(shared("shepherd.quota.status").message, "2 updated");
  const accounts = shared("shepherd.quota.accounts");
  assert.equal(accounts.find(a => a.provider === "copilot").windows[0].left, 62);
  assert.equal(accounts.find(a => a.provider === "opencode").windows[0].left, 24);
  programs = [{ address: "remote/t1", app: "copilot" }];
  calls.length = 0;
  foot.usage.fallback(cx, true);
  await Promise.all(tasks);
  assert.deepEqual(calls.sort(), ["remote/copilot", "remote/opencode"]);
});

test("unchanged labels still roll over, and moves and account changes invalidate usage", async () => {
  const { entries } = await import("../usage.js");
  data.clear();
  const now = Date.now();
  const t = { address: "aa/t1", labels: {} };
  programs = [t];
  const report = used => JSON.stringify({ provider: "claude", at: now, five_hour: { used, resets: now + 100 } });
  t.labels["shepherd.quota"] = report(10);
  assert.equal(entries(now)[0].windows[0].used, 10);
  assert.equal(entries(now + 100)[0].windows[0].rolled, true);
  assert.equal(entries(now)[0].windows[0].used, 10);
  t.address = "bb/t1";
  assert.deepEqual(entries(now)[0].machines, ["bb"]);
  t.labels["shepherd.quota"] = report(20);
  assert.equal(entries(now)[0].windows[0].used, 20);
  programs = [];
  assert.deepEqual(entries(now), []);
});

test("the foot shows Raven's Rest only with both mod files and rechecks on click", async () => {
  const { default: Quota } = await ready;
  all = false;
  programs = [];
  async function render() {
    clicks.clear();
    const quota = new Quota();
    quota.init({}, cx);
    await Promise.all(tasks);
    quota.render(cx);
    assert.ok(clicks.has("settings") && !clicks.has("swarm"));
  }
  await render();
  assert.ok(!clicks.has("overview"));
  files.add("/app/mods/ravens-rest/mod.json");
  await render();
  assert.ok(!clicks.has("overview"));
  files.add("/app/mods/ravens-rest/main.js");
  await render();
  await clicks.get("overview")();
  files.clear();
  await clicks.get("overview")();
  assert.deepEqual(overlays, [{ mod: "ravens-rest", kind: "dialog", width: 1, height: 1 }]);
});
