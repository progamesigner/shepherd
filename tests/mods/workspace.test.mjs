import test from "node:test";
import assert from "node:assert/strict";
import { mockHost, View, elements, clicks } from "../support/host.mjs";

const store = new Map();
const commands = [];
const overlays = [];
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
export const notify = () => {};
export const hc = async () => ({ code: 0, stdout: '{"machines":[]}', stderr: "" });
export const exec = async (...args) => { execCalls.push(args); return execImpl(...args); };
export const watchFolder = async () => [];
export const nextCommand = async () => new Promise(() => {});

let ShepherdWorkspace, assignColors, Usage, entries, panelItems;

test.before(async () => {
  const mock = mockHost(import.meta.url);
  ({ default: ShepherdWorkspace } = await import("../../mods/shepherd-workspace/main.js"));
  ({ assignColors } = await import("../../mods/shepherd-workspace/state/spaces.js"));
  ({ Usage, entries } = await import("../../mods/shepherd-workspace/state/usage.js"));
  ({ panelItems } = await import("../../mods/shepherd-workspace/state/panels.js"));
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
