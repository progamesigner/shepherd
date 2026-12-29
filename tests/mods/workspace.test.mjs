import test from "node:test";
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
export const setAgentOrder = () => {};
export const theme = () => ({ background: "#111", foreground: "#eee", muted: "#999", dim: "#666", border: "#333", hover: "#222", selected: "#2a2a2a", popover: "#181818", chrome: "#141414", accent: "#5b8def", working: "#e3814f", blocked: "#d9649a", done: "#3fae6a", ansi1: "#d9649a", ansi2: "#3fae6a", ansi3: "#e3814f", ansi4: "#5b8def", input: "#444", raised: "#202020" });
export const props = () => currentProps;
export const window = () => ({ active: true, platform: "linux", buttons: false });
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
  assert.ok(foldNode.calls.includes("min_w"));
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

test("Usage checks a reset window even when the label is recent", async t => {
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
  assert.equal(execCalls.length, 0);
  for (let i = 1; i <= 2; i++) {
    now += 60000;
    u.fallback(host);
    await pending;
    assert.equal(execCalls.length, i);
  }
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
  u.fallback(cx, true);
  await new Promise(r => setTimeout(r, 10));
  assert.equal(execCalls[0][0], "shepherd");
  assert.deepEqual(execCalls[0][1], ["usage", "claude"]);
  const list = entries(Date.now(), currentTerminals);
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
  const labels = new LabelReconciler();
  const sp = [{ id: "s1", name: "hq", tabs: [{ id: "tb1", name: "1" }] }];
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
