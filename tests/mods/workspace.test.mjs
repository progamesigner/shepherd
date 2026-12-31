import test from "node:test";
import manifest from "../../mods/shepherd-workspace/mod.json" with { type: "json" };
import assert from "node:assert/strict";
import { mockHost, View, elements, clicks, nodes } from "../support/host.mjs";

const store = new Map();
const commands = [];
const overlays = [];
const notifications = [];
const hcCalls = [];
let currentSpaces = [];
let currentPanes = [];
let currentTerminals = [];
let currentAgents = [];
let currentLayout = null;
let currentProps = {};
let currentWindow = { active: true, platform: "linux", buttons: false };
let execCalls = [];
let execImpl = async () => ({ code: 0, stdout: "{}", stderr: "" });

export { View };
const labels = [];
export const { div, h_flex, v_flex, svg, image } = elements(value => labels.push(value));
export const Button = { new: () => div() };
export const HoverCard = { new: () => div() };
export const ScrollHandle = { new: () => ({ scroll_to_item() {} }) };
export const Input = { new: () => div() };
export const InputState = { new: () => ({ on() {}, set_value() {}, value: () => "", focus() {} }) };
export const agents = () => currentAgents;
export const terminals = () => currentTerminals;
export const panes = () => currentPanes;
export const spaces = () => currentSpaces;
export const machines = () => [];
export const focused = () => ({ pane: currentPanes[0]?.pane ?? null, terminal: currentPanes[0]?.terminal ?? null });
export const shared = k => store.get(k);
export const setShared = (k, v) => store.set(k, v);
let agentOrder;
export const setAgentOrder = order => { agentOrder = order; };
export const theme = () => ({ background: "#111", foreground: "#eee", muted: "#999", dim: "#666", border: "#333", hover: "#222", selected: "#2a2a2a", popover: "#181818", chrome: "#141414", accent: "#5b8def", working: "#e3814f", blocked: "#d9649a", done: "#3fae6a", ansi1: "#d9649a", ansi2: "#3fae6a", ansi3: "#e3814f", ansi4: "#5b8def", input: "#444", raised: "#202020" });
export const props = () => currentProps;
export const window = () => currentWindow;
export const layout = () => currentLayout;
export const layoutOptions = () => ({ sidebar_button: "hide", space_marks: "color", helpers: "show", lone_header: "hide" });
export const settings = () => ({ zoom: 1 });
export const home = () => "/home/user";
export const appHome = () => "/tmp/herdr-app";
export const updates = () => null;
export const checking = () => true;
export const keys = () => [];
export const run = (cmd, args) => commands.push([cmd, args]);
export const openOverlay = opts => overlays.push(opts);
export const closeOverlay = () => {};
export const notify = opts => notifications.push(opts);
export const hc = async args => { hcCalls.push(args); return { code: 0, stdout: '{"machines":[]}', stderr: "" }; };
export const exec = async (...args) => { execCalls.push(args); return execImpl(...args); };
export const watchFolder = async () => [];
export const nextCommand = async () => new Promise(() => {});

let ShepherdWorkspace, assignColors, Usage, entries, panelItems, LabelReconciler;

test.before(async () => {
  const mock = mockHost(import.meta.url);
  ({ default: ShepherdWorkspace } = await import("../../mods/shepherd-workspace/main.js"));
  ({ assignColors } = await import("../../mods/shepherd-workspace/state/spaces.js"));
  ({ Usage, entries } = await import("../../mods/shepherd-workspace/state/usage.js"));
  ({ panelItems } = await import("../../mods/shepherd-workspace/state/panels.js"));
  ({ LabelReconciler } = await import("../../mods/shepherd-workspace/state/labels.js"));
  mock.deregister();
});

globalThis.localStorage = {
  _m: new Map(),
  getItem(k) { return this._m.get(k) ?? null; },
  setItem(k, v) { this._m.set(k, v); },
  removeItem(k) { this._m.delete(k); },
};

const cx = {
  timer: { every() {}, after() {} },
  spawn(fn) { fn(cx); },
  notify() {},
  focus_handle: () => ({ focus() {} }),
  write_to_clipboard() {},
};

test("Fast comes from the hook while PR and CI follow the pane checkout", async () => {
  const { header, contextCard } = await import("../../core/card.js");
  const { badgeFor } = await import("../../mods/shepherd-workspace/state/badges.js");
  const session = { model: "demo", effort: "high", fast: true };
  const term = { labels: { "shepherd.session": JSON.stringify(session) } };
  const pane = { terminal: "t1", branch: "work", cwd: "/repo", program: { agent: true } };
  const git = { branch: "work", pr: { n: 42, state: "approved", url: "https://example.com/pr/42" }, ci: { state: "success" } };
  store.set("shepherd.git.reviews", { '[null,"/repo"]': git });
  const view = header(pane, term);
  const start = labels.length;
  contextCard(theme(), "demo", "t1", view.session, null, Date.now());
  const { reviewFor } = await import("../../core/protocol.js");
  const at = p => reviewFor(store.get("shepherd.git.reviews"), p);
  assert.ok(labels.slice(start).includes("High"));
  assert.ok(labels.slice(start).includes("⚡ Fast"));
  assert.equal(badgeFor(term, at(pane)).number, "#42");
  assert.equal(badgeFor(term, git).mark, "✓");
  assert.match(badgeFor(term, git).title, /Approved/);
  assert.equal(at({ ...pane, branch: "other" }), null);
  assert.equal(at({ ...pane, terminal: "remote/t1" }), null);
  store.clear();
});

test("context and quota cards display context used, quota left and reading times", async () => {
  const { contextCard } = await import("../../core/card.js");
  const now = Date.parse("2026-12-30T02:00:00Z");
  const start = labels.length;
  contextCard(theme(), "demo", "t1", { ctx: 40, ctx_at: now - 120000 },
    { name: "demo", at: now - 60000, windows: [{ label: "5h", left: 25, resets: now + 3600000, span: 18000000 }] }, now);
  const shown = labels.slice(start).map(String).join(" ");
  assert.match(shown, /40%/);
  assert.match(shown, /25%/);
  assert.doesNotMatch(shown, /75%/);
  assert.match(shown, /2m/);
  assert.match(shown, /1m/);
});

test("context uses raw counts and only explicit compaction thresholds", async () => {
  const { contextCard } = await import("../../core/card.js");
  const now = Date.parse("2026-12-30T02:00:00Z");
  const start = labels.length;
  const account = { name: "demo", at: now - 60000,
    windows: [{ label: "5h", left: 25, resets: now + 3600000, span: 18000000, out: now + 1200000 }] };
  contextCard(theme(), "demo", "t1", { ctx: 40, tokens: 80000, size: 200000, ctx_at: now - 120000 }, account, now);
  contextCard(theme(), "demo", "t1", { ctx: 50, tokens: 80000, size: 200000, ctx_at: now - 120000 }, account, now);
  const shown = labels.slice(start).map(String).join(" ");
  assert.match(shown, /120k free/);
  assert.doesNotMatch(shown, /Compact/);
  assert.match(shown, /out in 20m/);
  const next = labels.length;
  contextCard(theme(), "demo", "t1", { tokens: 80000, size: 200000, ctx: 40, compact_at: 160000 },
    { ...account, at: now - 31 * 60000 }, now);
  assert.match(labels.slice(next).join(" "), /Compact.*160k.*80k to go/);
  assert.doesNotMatch(labels.slice(next).join(" "), /out in/);
  assert.match(shown, /↻ 1h 0m/);
});

test("Fast is visible without an effort value in the pane and hover card", async () => {
  const { contextCard } = await import("../../core/card.js");
  currentProps = { view: "pane", pane: "p-fast" };
  currentPanes = [{ pane: "p-fast", terminal: "t-fast", program: { agent: true } }];
  currentTerminals = [{ address: "t-fast", labels: { "shepherd.session": JSON.stringify({ fast: true }) } }];
  const view = new ShepherdWorkspace();
  view.init(currentProps, cx);
  const start = labels.length;
  view.render(cx);
  contextCard(theme(), "demo", "t-fast", { fast: true }, null, Date.now());
  const shown = labels.slice(start).map(String).join(" ");
  assert.match(shown, /⚡/);
  assert.match(shown, /Fast/);
});

test("quota dialog warns about fast consumption before the low limit", () => {
  currentProps = { view: "quota", all: true };
  const view = new ShepherdWorkspace();
  view.init(currentProps, cx);
  view.impl.icons = new Map();
  const now = Date.now(), start = labels.length;
  view.impl.usageWindow(theme(), [{ key: "a", provider: "claude", at: now, machines: [],
    windows: [{ label: "5h", used: 40, resets: now + 14400000, span: 18000000 }] }], now);
  assert.match(labels.slice(start).map(String).join(" "), /May run out early/);
});

test("quota sidebar and details display remaining values without changing the shared feed", () => {
  currentProps = { view: "quota" };
  const view = new ShepherdWorkspace();
  view.init(currentProps, cx);
  view.impl.icons = new Map();
  const start = labels.length;
  const now = Date.now();
  const window = { id: "five", label: "5h", used: 75, resets: now + 3600000, span: 18000000 };
  view.impl.compact(theme(), { key: "account", provider: "claude", at: now - 120000, windows: [window] });
  view.impl.cell(theme(), "window", window, now);
  const shown = labels.slice(start).map(String).join(" ");
  assert.match(shown, /25%/);
  assert.doesNotMatch(shown, /75%/);
  assert.doesNotMatch(shown, /2m/);
});

test("ShepherdWorkspace dispatches brand, agents, quota, tabs, pane, and menu views", () => {
  currentSpaces = [{ id: "s1", name: "Shepherd", active: true, tabs: [{ id: "tb1", name: "work", active: true }] }];
  currentPanes = [{ pane: "p1", tab: "tb1", terminal: "t1", cwd: "/home/user/shepherd", focused: true, program: { name: "Claude Code", key: "claude", agent: true } }];
  currentTerminals = [{
    address: "t1", state: "live", status: "working",
    labels: {
      "shepherd.session": JSON.stringify({ model: "Claude Opus", ctx: 40 }),
      "shepherd.activity": JSON.stringify({
        v: 2, phase: "working", turn: 1,
        tool: { id: "u1", kind: "edit", name: "Edit", summary: "core/protocol.js", path: "core/protocol.js", at: 1000 },
        attention: null, last_error: null, streak: 2, touched: ["core/protocol.js"], checks: [], caps: null, seq: 3, at: 1000,
      }),
    },
  }];
  currentAgents = [{ address: "t1", pane: "p1", tab: "tb1", status: "working", focused: true, program: { name: "Claude Code", key: "claude", agent: true } }];
  currentLayout = {
    id: "root",
    children: [
      { id: "sidebar", size: { px: 268 }, hidden: false, children: [] },
      { id: "conversation", active: "main", children: [{ id: "main" }, { id: "chat-page" }] },
      { id: "panel", hidden: true, children: [{ id: "panel-body", active: "project", children: [{ id: "project" }, { id: "preview" }] }] },
      { id: "maestro", hidden: true },
    ],
  };

  for (const view of ["brand", "agents", "quota", "tabs", "pane", "menu"]) {
    currentProps = view === "pane" ? { view, pane: "p1" } : view === "menu" ? { view, tab: "tab", target: { id: "tb1", space: "s1" } } : { view };
    const instance = new ShepherdWorkspace();
    instance.init(currentProps, cx);
    assert.ok(instance.render(cx));
  }
});

test("dragging pins orders agents and shells across views without moving tabs", () => {
  const addresses = ["t1", "remote/t1", "t3"];
  currentProps = { view: "agents" };
  currentSpaces = [{ id: "s1", active: true, tabs: addresses.map(id => ({ id })) }];
  currentPanes = addresses.map(terminal => ({ terminal, pane: terminal, tab: terminal }));
  currentTerminals = addresses.map(address => ({ address, labels: { "herdr.pinned": "1" } }));
  currentAgents = addresses.slice(0, 2).map(address => ({ address, pane: address, tab: address, pinned: true, status: "idle" }));
  const sidebar = () => {
    const view = new ShepherdWorkspace();
    view.init(currentProps, cx);
    return view;
  };
  const render = view => {
    view.render(cx);
    return nodes.get("ag-list").children.map(row => row.id).filter(id => id?.startsWith("pin-drag-"));
  };
  const view = sidebar();
  const ids = addresses.map(address => "pin-drag-" + address);
  assert.deepEqual(render(view), ids);
  const start = commands.length;
  nodes.get(ids[0]).down({}, cx);
  nodes.get("tab-drag-pane-t3").up({}, cx);
  nodes.get("tab-drag-ag-t1").down({}, cx);
  nodes.get(ids[2]).up({}, cx);
  assert.deepEqual(render(view), ids);
  nodes.get(ids[0]).down({}, cx);
  nodes.get(ids[2]).up({}, cx);
  store.set("agents.sort", "priority");
  assert.deepEqual(render(sidebar()), [ids[1], ids[2], ids[0]]);
  assert.deepEqual(agentOrder, ["remote/t1", "t1"]);
  assert.ok(!commands.slice(start).some(([cmd]) => cmd === "tab.move"));
  nodes.get(ids[0]).down({}, cx);
  nodes.get(ids[1]).up({}, cx);
  store.delete("agents.sort");
  assert.deepEqual(render(view), ids);
  nodes.get("tab-drag-ag-t1").down({}, cx);
  nodes.get("tab-drag-pane-t3").up({}, cx);
  assert.deepEqual(commands.pop(), ["tab.move", { id: "t1", index: 3 }]);
  localStorage.removeItem("pins.order");
});

test("blocked sidebar rows use a warning icon instead of a variable-width label", () => {
  currentAgents = [{ address: "t1", pane: "p1", tab: "tb1", status: "blocked" }];
  currentPanes = [{ pane: "p1", tab: "tb1", terminal: "t1" }];
  currentTerminals = [{ address: "t1", state: "live", status: "blocked", labels: {} }];
  currentSpaces = [{ id: "s1", active: true, tabs: [{ id: "tb1", name: "work" }] }];
  currentProps = { view: "agents" };
  const instance = new ShepherdWorkspace();
  instance.init(currentProps, cx);
  labels.length = 0;
  instance.render(cx);
  assert.ok(!labels.includes("Needs you"), JSON.stringify(labels));
  assert.ok(labels.includes("⚠"));
});

test("sub-agent button releases the count space when expanded", () => {
  globalThis.localStorage.setItem("helpers.folded", JSON.stringify({ t1: true }));
  currentAgents = [{ address: "t1", pane: "p1", tab: "tb1", status: "idle" }];
  currentPanes = [{ pane: "p1", tab: "tb1", terminal: "t1" }];
  currentTerminals = [
    { address: "t1", state: "live", status: "idle", labels: {} },
    { address: "t2", state: "live", status: "working", parent: "t1", labels: {} },
    { address: "t3", state: "live", status: "idle", parent: "t1", labels: {} },
  ];
  currentSpaces = [{ id: "s1", active: true, tabs: [{ id: "tb1", name: "work" }] }];
  currentProps = { view: "agents" };
  const instance = new ShepherdWorkspace();
  instance.init(currentProps, cx);
  nodes.clear();
  instance.render(cx);
  const foldNode = nodes.get("fold-t1");
  assert.ok(foldNode);
  assert.ok(!foldNode.calls.includes("min_w"));
  assert.ok(foldNode.calls.includes("justify_end"));
  assert.equal(foldNode.children.length, 2);
  assert.deepEqual(foldNode.children[0].children, ["2"]);
  assert.equal(foldNode.children[1].kind, "svg");
  assert.match(foldNode.children[1].arg, /chevron-right\.svg$/);
  clicks.get("fold-t1")({}, { ...cx, stop_propagation() {} });
  instance.render(cx);
  const expanded = nodes.get("fold-t1");
  assert.equal(expanded.children.length, 1);
  assert.match(expanded.children[0].arg, /chevron-down\.svg$/);
  assert.ok(!expanded.calls.includes("min_w"));
  assert.ok(expanded.calls.includes("size"));
  assert.ok(expanded.calls.includes("justify_center"));
  globalThis.localStorage.removeItem("helpers.folded");
});

test("assignColors preserves colors across reorder and picks least used for new spaces", () => {
  store.clear();
  const c1 = assignColors([{ id: "a", name: "A" }, { id: "b", name: "B" }]);
  const colorA = c1({}, "a"), colorB = c1({}, "b");
  assert.notEqual(colorA, colorB);
  const c2 = assignColors([{ id: "b", name: "B" }, { id: "a", name: "A" }, { id: "c", name: "C" }]);
  assert.equal(c2({}, "a"), colorA);
  assert.equal(c2({}, "b"), colorB);
  assert.notEqual(c2({}, "c"), colorA);
  assert.notEqual(c2({}, "c"), colorB);
});

test("Usage discovers a newly focused provider and retries transient failures on the timer", async t => {
  store.clear();
  currentTerminals = currentAgents = currentPanes = [];
  execCalls = [];
  let tick, pending;
  const host = { ...cx, timer: { every(ms, fn) { tick = fn; } }, spawn(fn) { pending = fn(host); } };
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  execImpl = async () => ({ stdout: execCalls.length <= 2 ? '{"error":"timeout"}'
    : '{"usage":{"five_hour":{"utilization":30}}}' });
  const u = new Usage(host);
  u.update(host, {});
  currentAgents = [{ address: "t1", app: "claude" }];
  u.update(host, { provider: "claude", machine: "" });
  assert.equal(execCalls.length, 1);
  await pending;
  tick(host);
  assert.equal(execCalls.length, 1);
  now += 60000;
  tick(host);
  await pending;
  assert.equal(execCalls.length, 2);
  now += 60000;
  tick(host);
  assert.equal(execCalls.length, 2);
  now += 60000;
  tick(host);
  await pending;
  assert.equal(execCalls.length, 3);
  assert.equal(store.get("shepherd.quota.accounts")[0].windows[0].left, 70);
  now += 60000;
  tick(host);
  assert.equal(execCalls.length, 3);
});

test("Usage ignores old terminal reports and polls again at reset", async t => {
  store.clear();
  execCalls = [];
  currentAgents = currentPanes = [];
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  currentTerminals = [{ address: "t1", app: "claude", labels: {
    "shepherd.quota": JSON.stringify({ v: 1, provider: "claude", at: now,
      five_hour: { used: 100, resets: now + 60000 }, seven_day: { used: 50 } }),
  } }];
  let pending;
  const host = { ...cx, spawn(fn) { pending = fn(host); } };
  execImpl = async () => ({ stdout: JSON.stringify({ usage: {
    five_hour: { utilization: 1, resets_at: now + 60000 },
  } }) });
  const u = new Usage(host);
  u.update(host);
  await pending;
  assert.equal(execCalls.length, 1);
  for (let i = 2; i <= 3; i++) {
    now += 60000;
    u.poll(host);
    await pending;
    assert.equal(execCalls.length, i);
  }
});

test("Usage polls Antigravity on the agent machine and refreshes without a terminal report", async () => {
  store.clear();
  execCalls = [];
  currentAgents = currentPanes = [];
  currentTerminals = [{ address: "remote/t1", app: "agy", labels: {} }];
  let pending;
  const host = { ...cx, spawn(fn) { pending = fn(host); } };
  execImpl = async () => ({ stdout: JSON.stringify({ usage: { windows: [{ id: "gemini-5h", used: 15 }] } }) });
  const u = new Usage(host);
  u.update(host);
  await pending;
  assert.deepEqual(execCalls, [["shepherd", ["usage", "antigravity"], { on: "remote" }]]);
  assert.equal(store.get("shepherd.quota.accounts")[0].windows[0].left, 85);
  store.set("shepherd.quota.refresh", 1);
  u.update(host);
  await pending;
  assert.equal(execCalls.length, 2);
  assert.equal(store.get("shepherd.quota.status").message, "1 updated");
});

test("Usage polls `shepherd usage <provider>` and publishes sorted accounts feed", async () => {
  store.clear();
  execCalls = [];
  execImpl = async () => ({
    code: 0,
    stdout: JSON.stringify({
      account: { id: "acct1", email: "dev@example.com" },
      usage: { five_hour: { utilization: 30, resets_at: Math.floor(Date.now() / 1000) + 3600 } },
    }),
    stderr: "",
  });
  currentTerminals = [{ address: "t1", app: "claude", labels: {} }];
  currentAgents = [{ address: "t1", app: "claude" }];
  currentPanes = [];
  const u = new Usage(cx);
  u.poll(cx, true);
  await new Promise(r => setTimeout(r, 10));
  assert.equal(execCalls[0][0], "shepherd");
  assert.deepEqual(execCalls[0][1], ["usage", "claude"]);
  const list = entries(Date.now());
  assert.equal(list.length, 1);
  assert.equal(list[0].windows[0].used, 30);
});

test("panelItems respects layout stack order and custom labels", () => {
  const items = panelItems(
    { children: [{ id: "project" }, { id: "preview" }] },
    { project: { title: "Project", icon: "folder.svg" } },
  );
  assert.deepEqual(items, [
    { id: "project", title: "Project", icon: "folder.svg" },
    { id: "preview", title: "Preview", icon: "mods/workspace-chrome/monitor.svg" },
  ]);
});

test("LabelReconciler ignores shepherd.tab-name on background children and finished terminals", async () => {
  commands.length = 0;
  notifications.length = 0;
  hcCalls.length = 0;
  const labels = new LabelReconciler();
  const sp = [{ id: "s1", name: "hq", tabs: [{ id: "tb1", name: "Muninn inventory" }, { id: "tb2", name: "2" }] }];
  const ps = [{ pane: "p1", tab: "tb1", terminal: "t1" }, { pane: "p2", tab: "tb2", terminal: "t4" }];
  const ts = [
    { address: "t1", state: "live", labels: {} },
    { address: "t2", state: "live", parent: "t1", labels: { "shepherd.tab-name": "Slice 0" } },
    { address: "t3", state: "live", parent: "t1", labels: { "shepherd.tab-name": "Slice 1" } },
    { address: "t4", state: "finished", labels: { "shepherd.tab-name": "Old task" } },
  ];

  labels.observe(cx, ts, ps, sp);
  await new Promise(r => setTimeout(r, 10));

  assert.deepEqual(notifications, []);
  assert.deepEqual(commands, []);
  assert.deepEqual(hcCalls, []);
});

test("LabelReconciler renames tab for direct pane terminal, clears label, and warns on split-pane conflict", async () => {
  commands.length = 0;
  notifications.length = 0;
  hcCalls.length = 0;
  currentWindow = { active: true, platform: "linux", buttons: false };
  const labels = new LabelReconciler();
  const sp = [{ id: "s1", name: "hq", active: true, tabs: [{ id: "tb1", name: "1", active: true }] }];
  const ps = [{ pane: "p1", tab: "tb1", terminal: "t1" }];
  const ts = [
    { address: "t1", state: "live", labels: { "shepherd.tab-name": "Debug" } },
    { address: "t2", state: "live", parent: "t1", labels: { "shepherd.tab-name": "Child task" } },
  ];

  labels.observe(cx, ts, ps, sp);
  await new Promise(r => setTimeout(r, 10));
  assert.deepEqual(commands, [["tab.rename", { id: "tb1", name: "Debug" }]]);
  assert.deepEqual(notifications, []);

  // Once Herdr applies the rename, Shepherd clears the label from the pane terminal only.
  sp[0].tabs[0].name = "Debug";
  labels.observe(cx, ts, ps, sp);
  await new Promise(r => setTimeout(r, 10));
  assert.deepEqual(hcCalls, [["label", "t1", "shepherd.tab-name="]]);

  // Two direct pane terminals in the same split tab requesting different names still warn.
  const splitPanes = [
    { pane: "p1", tab: "tb1", terminal: "t1" },
    { pane: "p2", tab: "tb1", terminal: "t5" },
  ];
  const splitTerms = [
    { address: "t1", state: "live", labels: { "shepherd.tab-name": "Alpha" } },
    { address: "t5", state: "live", labels: { "shepherd.tab-name": "Beta" } },
  ];
  labels.observe(cx, splitTerms, splitPanes, sp);
  await new Promise(r => setTimeout(r, 10));
  assert.equal(notifications.length, 1);
  assert.match(notifications[0].body, /Conflicting shepherd\.tab-name requests/);
});

test("LabelReconciler defers inactive and non-focused screens so only one screen renames a tab", async () => {
  commands.length = 0;
  notifications.length = 0;
  hcCalls.length = 0;
  const timers = [];
  const timedCx = {
    ...cx,
    timer: { every() {}, after(ms, fn) { timers.push({ ms, fn }); } },
  };
  const liveSpaces = [{ id: "s1", name: "hq", machine: "remote", active: true, tabs: [
    { id: "tb1", name: "1", active: false },
    { id: "tb2", name: "other", active: true },
  ] }];
  const livePanes = [{ pane: "p1", tab: "tb1", terminal: "remote/t1" }];
  const liveTerminals = [{ address: "remote/t1", state: "live", labels: { "shepherd.tab-name": "Fix race" } }];
  currentSpaces = liveSpaces;
  currentPanes = livePanes;
  currentTerminals = liveTerminals;

  // Screen B is active on a different tab, so it defers instead of racing Screen A.
  currentWindow = { active: true, platform: "linux", buttons: false };
  const screenB = new LabelReconciler({ random: () => 0 });
  screenB.observe(timedCx, liveTerminals, livePanes, liveSpaces);
  await new Promise(r => setTimeout(r, 10));
  assert.deepEqual(commands, []);
  assert.equal(timers.length, 1);
  assert.ok(timers[0].ms >= 1000);

  // Screen C is in the background, so it defers even longer than Screen B.
  currentWindow = { active: false, platform: "linux", buttons: false };
  const screenC = new LabelReconciler({ random: () => 0 });
  screenC.observe(timedCx, liveTerminals, livePanes, liveSpaces);
  await new Promise(r => setTimeout(r, 10));
  assert.deepEqual(commands, []);
  assert.equal(timers.length, 2);
  assert.ok(timers[1].ms > timers[0].ms);

  // Even the periodic reconcile on an inactive screen must not bypass deferral.
  screenC.reconcile(timedCx, liveTerminals, livePanes, liveSpaces);
  await new Promise(r => setTimeout(r, 10));
  assert.deepEqual(commands, []);

  // Once Screen A's rename syncs in, Screen B and Screen C cancel their rename timers.
  liveSpaces[0].tabs[0].name = "Fix race";
  currentWindow = { active: true, platform: "linux", buttons: false };
  screenB.observe(timedCx, liveTerminals, livePanes, liveSpaces);
  currentWindow = { active: false, platform: "linux", buttons: false };
  screenC.observe(timedCx, liveTerminals, livePanes, liveSpaces);
  timers[0].fn(timedCx);
  timers[1].fn(timedCx);
  await new Promise(r => setTimeout(r, 10));
  assert.deepEqual(commands, []);
  assert.deepEqual(hcCalls, []);
});

test("LabelReconciler falls back on an inactive screen when no other screen renames, and upgrades on focus", async () => {
  commands.length = 0;
  notifications.length = 0;
  hcCalls.length = 0;
  const timers = [];
  const timedCx = {
    ...cx,
    timer: { every() {}, after(ms, fn) { timers.push({ ms, fn }); } },
  };
  currentSpaces = [{ id: "s1", name: "hq", machine: "remote", active: true, tabs: [{ id: "tb1", name: "1", active: true }] }];
  currentPanes = [{ pane: "p1", tab: "tb1", terminal: "remote/t1" }];
  currentTerminals = [{ address: "remote/t1", state: "live", labels: { "shepherd.tab-name": "Solo" } }];
  currentWindow = { active: false, platform: "linux", buttons: false };

  const labels = new LabelReconciler({ random: () => 0 });
  labels.observe(timedCx, currentTerminals, currentPanes, currentSpaces);
  assert.deepEqual(commands, []);
  assert.equal(timers.length, 1);

  // When the fallback timer fires and nobody renamed it yet, this screen performs the rename.
  timers[0].fn(timedCx);
  await new Promise(r => setTimeout(r, 10));
  assert.deepEqual(commands, [["tab.rename", { id: "tb1", name: "Solo" }]]);

  // If the user focuses the window while a rename is still deferred, it upgrades and runs immediately.
  commands.length = 0;
  timers.length = 0;
  currentTerminals = [{ address: "remote/t1", state: "live", labels: { "shepherd.tab-name": "Urgent" } }];
  labels.observe(timedCx, currentTerminals, currentPanes, currentSpaces);
  assert.deepEqual(commands, []);
  assert.equal(timers.length, 1);
  currentWindow = { active: true, platform: "linux", buttons: false };
  labels.observe(timedCx, currentTerminals, currentPanes, currentSpaces);
  await new Promise(r => setTimeout(r, 10));
  assert.deepEqual(commands, [["tab.rename", { id: "tb1", name: "Urgent" }]]);
});

test("LabelReconciler defers space.new on inactive screens and cancels when another screen creates the space", async () => {
  commands.length = 0;
  notifications.length = 0;
  hcCalls.length = 0;
  const timers = [];
  const timedCx = {
    ...cx,
    timer: { every() {}, after(ms, fn) { timers.push({ ms, fn }); } },
  };
  currentSpaces = [{ id: "s1", name: "hq", machine: "remote", active: true, tabs: [] }];
  currentPanes = [];
  currentTerminals = [{ address: "remote/t9", state: "live", cwd: "/repo", labels: { "shepherd.space-name": "NewSpace" } }];
  currentWindow = { active: false, platform: "linux", buttons: false };

  const labels = new LabelReconciler({ random: () => 0 });
  labels.observe(timedCx, currentTerminals, currentPanes, currentSpaces);
  assert.deepEqual(commands, []);
  assert.equal(timers.length, 1);

  // Another screen creates NewSpace before this screen's timer fires.
  currentSpaces.push({ id: "remote/s2", name: "NewSpace", machine: "remote", active: false, tabs: [] });
  timers[0].fn(timedCx);
  await new Promise(r => setTimeout(r, 10));
  assert.deepEqual(commands, []);
  currentWindow = { active: true, platform: "linux", buttons: false };
});

test("Chat toolbar shows only the target pane's branch and folder in a split tab", () => {
  currentSpaces = [{ id: "s1", active: true, tabs: [{ id: "tb1", name: "work", active: true }] }];
  currentPanes = [
    { pane: "p1", tab: "tb1", terminal: "t1", app: "codex", branch: "other", cwd: "/first", focused: true },
    { pane: "p2", tab: "tb1", terminal: "t2", app: "codex", branch: "main", cwd: "/second" },
  ];
  currentLayout = { id: "root", children: [{ id: "conversation", active: "chat-page" }] };
  store.set("shepherd.chat", { tb1: "t2" });
  currentProps = { view: "tabs" };
  const instance = new ShepherdWorkspace();
  instance.init(currentProps, cx);
  labels.length = 0;
  instance.render(cx);
  assert.ok(labels.includes("main"));
  assert.ok(labels.includes("/second"));
  assert.ok(!labels.includes("other"));
  store.delete("shepherd.chat");
});

test("review lookups share one request per branch and ignore results after a switch", async t => {
  const { SpaceState } = await import("../../mods/shepherd-workspace/state/spaces.js");
  store.clear();
  let now = Date.now(), branch = "first", finish, requests = 0;
  t.mock.method(Date, "now", () => now);
  const jobs = [];
  const host = { ...cx, spawn(fn) { jobs.push(fn(host)); } };
  currentSpaces = [{ id: "s", machine: "remote", tabs: [{ id: "tab" }] }];
  currentPanes = ["/repo", "/repo/sub"].map((cwd, i) => ({ pane: i, tab: "tab", terminal: "remote/t" + i, cwd }));
  execImpl = async (cmd, args) => {
    if (args.includes("status")) return { code: 0, stdout: "# branch.head " + branch };
    if (args.includes("rev-parse")) return { code: 0, stdout: "/repo\n/repo/.git\n" };
    if (cmd === "git") return { code: 0, stdout: "git@github.com:demo/repo.git" };
    requests++;
    if (branch === "first") await new Promise(resolve => { finish = resolve; });
    return { code: 0, stdout: JSON.stringify([{ headRefName: args.find(a => a.startsWith("--head=")).slice(7),
      number: branch === "second" ? 2 : 1, url: "https://example.com/pr" }]) };
  };
  const state = new SpaceState(host);
  const keys = state.due(now, currentSpaces, currentPanes);
  assert.equal(keys.size, 2);
  for (const key of keys) await state.check(key, host);
  assert.equal(requests, 1);
  branch = "second";
  for (const key of keys) await state.check(key, host);
  await Promise.resolve();
  finish();
  await Promise.all(jobs);
  state.share();
  assert.equal(requests, 2);
  const local = store.get("shepherd.git.checkouts");
  assert.equal(local['["remote","/repo/sub"]'].branch, "second");
  assert.equal(local['["remote","/repo/sub"]'].at, now);
  const reviews = Object.values(store.get("shepherd.git.reviews"));
  assert.equal(reviews.length, 2);
  assert.ok(reviews.every(r => r.branch === "second" && r.pr.n === 2));
  now += 6 * 60000;
  execImpl = async () => { throw Error("offline"); };
  for (const key of keys) await state.check(key, host);
  state.share();
  assert.deepEqual(store.get("shepherd.git.reviews"), {});
  assert.deepEqual(store.get("shepherd.git.checkouts"), {});
});

test("usage follows the CLI login on each machine and coalesces duplicate terminals", async () => {
  store.clear();
  currentAgents = currentPanes = [];
  currentTerminals = ["one/t1", "one/t2", "two/t1"].map(address => ({ address, app: "claude" }));
  execCalls = [];
  let login = "shared";
  execImpl = async (_, args, { on }) => ({ stdout: JSON.stringify({
    account: { id: on === "one" ? login : "shared" }, usage: { five_hour: { utilization: 20 } },
  }) });
  const jobs = [];
  const host = { ...cx, spawn(fn) { jobs.push(fn(host)); } };
  const u = new Usage(host);
  u.update(host);
  await Promise.all(jobs);
  assert.equal(execCalls.length, 2);
  assert.deepEqual(store.get("shepherd.quota.accounts")[0].users, ["one/t1", "one/t2", "two/t1"]);
  login = "changed";
  u.poll(host, true);
  await Promise.all(jobs);
  const accounts = store.get("shepherd.quota.accounts");
  assert.deepEqual(accounts.find(a => a.key === "claude:shared").users, ["two/t1"]);
  assert.deepEqual(accounts.find(a => a.key === "claude:changed").users, ["one/t1", "one/t2"]);
});

test("toolbar follows the focused checkout even when both branches are main", () => {
  currentProps = { view: "tabs" };
  currentSpaces = [{ id: "s", active: true, tabs: [{ id: "tab", active: true }] }];
  currentPanes = ["a", "b"].map(pane => ({ pane, terminal: pane, tab: "tab", cwd: "/" + pane, branch: "main", focused: pane === "b" }));
  currentTerminals = [];
  store.set("shepherd.spaces.git", { s: { branch: "main", dirty: 23 } });
  store.set("shepherd.git.checkouts", { '[null,"/b"]': { branch: "main", dirty: 7, ahead: 3 } });
  store.set("shepherd.git.reviews", { '[null,"/b"]': { branch: "main", pr: { n: 9, kind: "pr", title: "Selected" },
    ci: { state: "failure", passed: 4, total: 5 } } });
  currentTerminals = [{ address: "b", labels: { "shepherd.issue": '{"n":42}', "shepherd.preview": "https://example.com" } }];
  const tabs = new ShepherdWorkspace();
  tabs.init(currentProps, cx);
  const start = labels.length;
  tabs.render(cx);
  for (const expected of ["7", "↑3", "Selected", "#9", "✕", "4 / 5", "Issue #42", "↗"]) {
    assert.ok(labels.slice(start).includes(expected), expected);
  }
  assert.ok(!labels.slice(start).includes("23"));
  store.clear();
});

test("quota trigger shows remaining limits, warns at 80% context and drops expired windows", async () => {
  const { usageCard } = await import("../../core/card.js");
  const now = Date.now();
  const trigger = (ctx, at) => {
    usageCard(theme(), "limits", { name: "Test", id: "t1", session: { ctx }, acct: { at, windows: [
      { label: "5h", left: 82 }, { label: "expired", left: 1, resets: now - 1 }, { label: "7d", left: 42 },
    ] } }, now);
    const text = node => typeof node === "string" ? node : node.children.map(text).join(" ");
    return text(nodes.get("limits-t"));
  };
  assert.match(trigger(7, now), /5h.*82%.*7d.*42%/);
  assert.doesNotMatch(trigger(79, now), /79%|expired|⚠/);
  assert.match(trigger(80, now), /⚠ ctx 80%/);
  assert.match(trigger(7, now - 31 * 60000), /⚠ 31m/);
});

test("terminal right-click popup fits Close pane with copy and parent actions", () => {
  currentProps = { tab: "pane", target: { pane: "p", terminal: "t" } };
  currentPanes = [{ pane: "p", terminal: "t", cwd: "/repo" }];
  for (const parent of [null, "parent"]) {
    currentTerminals = [{ address: "t", parent }, { address: "parent" }];
    const menu = new ShepherdWorkspace();
    menu.init(currentProps, cx);
    menu.render(cx);
    const rows = nodes.get("menu").children;
    assert.ok(rows.at(-1).children.at(-1).children.some(n => n.children.includes("Close pane")));
    const dividers = rows.filter(row => row.children.length > 1).length;
    const height = 2 * 5 + rows.length * 29 + dividers * 9;
    const cap = manifest.overlay?.height ?? 260;
    assert.ok(cap >= height, `terminal popup caps ${height}px of content at ${cap}px`);
  }
});

test("sidebar menu keeps address and rename actions without the badge editor", () => {
  currentProps = { view: "menu", tab: "pane", target: { pane: "p", terminal: "t" } };
  currentPanes = [{ pane: "p", terminal: "t" }];
  currentTerminals = [{ address: "t", labels: { "shepherd.badge": "old" } }];
  const menu = new ShepherdWorkspace();
  menu.init(currentProps, cx);
  const start = labels.length;
  menu.render(cx);
  assert.ok(labels.slice(start).includes("Copy address"));
  assert.ok(labels.slice(start).includes("Rename"));
  assert.doesNotMatch(labels.slice(start).join(" "), /badge/i);
});

test("quota colors and card copy use the full remote address", async () => {
  const { usageCard, leftColor } = await import("../../core/card.js");
  const t = theme();
  assert.deepEqual([51, 50, 20, 19, null].map(n => leftColor(t, n)), [t.accent, t.ansi3, t.ansi3, t.ansi1, t.dim]);
  usageCard(t, "test-quota", { name: "Test", id: "t1", address: "remote/t1" });
  let copied;
  clicks.get("test-quota-copy")({}, { stop_propagation() {}, write_to_clipboard(value) { copied = value; } });
  assert.equal(copied, "remote/t1");
});

test("the toolbar spinner replaces generic working text but preserves tool summaries", () => {
  currentProps = { view: "tabs" };
  currentSpaces = [{ id: "s", active: true, tabs: [{ id: "tab", active: true, status: "working" }] }];
  currentPanes = [{ pane: "p", tab: "tab", terminal: "t", focused: true, program: { agent: true } }];
  const tabs = new ShepherdWorkspace();
  tabs.init(currentProps, cx);
  const render = tool => {
    currentTerminals = [{ address: "t", labels: { "shepherd.activity": JSON.stringify({ v: 2, phase: "working", tool }) } }];
    nodes.clear();
    tabs.render(cx);
    assert.ok(nodes.get("active-tab-picker").children.some(n => n.calls.includes("spin")));
    return nodes.has("tab-activity");
  };
  assert.equal(render(null), false);
  assert.equal(render({ kind: "edit", summary: "README.md" }), true);
});
