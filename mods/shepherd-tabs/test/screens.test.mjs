import test from "node:test";
import assert from "node:assert/strict";
import { mockHost, clicks, hovers, pointers, elements } from "../../../test-support/host.mjs";
import { readFileSync } from "node:fs";

const root = JSON.parse(readFileSync(new URL("../../../layouts/Shepherd.json", import.meta.url)));
const opened = [], commands = [], notices = [], labels = [];
const files = new Set();
let present = true, pending;
const backgrounds = new Map();
const end = new Error("end");
export const notify = n => notices.push(n);
export { View } from "../../../test-support/host.mjs";
export const layout = () => root, appHome = () => "/app", exists = path => files.has(path) || present && path.startsWith("/app/mods/maestro/");
export const props = () => ({}), theme = () => ({ selected: "selected" }), window = props, layoutOptions = props, settings = () => ({ zoom: 1 });
let workspace = [], activePanes = [];
const store = new Map();
export const spaces = () => workspace, panes = () => activePanes, terminals = () => [], checking = () => false;
export const shared = key => store.get(key), setShared = (key, value) => store.set(key, value);
export const closeOverlay = () => {}, home = () => null;
const lookups = [];
export const exec = async (command, args, { on }) => {
  lookups.push([command, on]);
  return { code: 0, stdout: "/home/ubuntu\n" };
};
export const run = (...args) => commands.push(args), openOverlay = options => opened.push(options);
export const nextCommand = async () => {
  if (!pending) throw end;
  const command = pending;
  pending = null;
  return command;
};
export const watchFolder = () => new Promise(() => {});
export const { div, h_flex, v_flex } = elements(label => labels.push(label), (id, color) => backgrounds.set(id, color));
const icons = [];
export const svg = path => { icons.push(path); return div(); }, image = svg, keys = () => [];
export const HoverCard = {}, Button = {}, ScrollHandle = {};
const hook = mockHost(import.meta.url, "fs/promises");
const ready = import("../main.js");
const brand = import("../../shepherd-brand/main.js");

test("Maestro precedes Project and toggles independently of Project and Preview", async () => {
  const { default: Tabs } = await ready;
  await brand;
  hook.deregister();
  const tabs = new Tabs();
  tabs.render({});
  assert.ok(!clicks.has("overview"));
  assert.deepEqual(labels, ["Space", "No tab", "Maestro", "Project", "Preview"]);
  commands.length = 0;
  await clicks.get("swarm")();
  assert.deepEqual(commands, [["layout.toggle", { id: "maestro" }]]);
  assert.deepEqual(opened, []);
  labels.length = 0;
  tabs.rowWidth = 600;
  tabs.render({});
  assert.deepEqual(labels, ["No tab"]);
  present = false;
  commands.length = 0;
  await clicks.get("swarm")();
  assert.deepEqual(commands, []);
  assert.match(notices[0].body, /Install the maestro mod/);
});

function start(Tabs) {
  const jobs = [], tabs = new Tabs();
  const cx = { notify() {}, spawn(fn) { jobs.push(fn(cx).catch(error => { if (error !== end) throw error; })); } };
  tabs.init({}, cx);
  return { tabs, jobs };
}

test("the palette and CLI swarm command toggle the block without opening a dialog", async () => {
  const { default: Tabs } = await ready;
  present = true;
  pending = "swarm";
  commands.length = 0;
  const { jobs } = start(Tabs);
  await Promise.race(jobs);
  assert.deepEqual(commands, [["layout.toggle", { id: "maestro" }]]);
  assert.deepEqual(opened, []);
});

test("a saved Show highlights Maestro only while the mod is installed", async () => {
  const { default: Tabs } = await ready;
  const { findNode } = await import("../ui.js");
  const block = findNode(root, "maestro");
  for (const [hidden, installed, selected] of [[false, false, false], [false, true, true], [true, true, false]]) {
    block.hidden = hidden;
    present = installed;
    const { tabs } = start(Tabs);
    await new Promise(resolve => setImmediate(resolve));
    backgrounds.clear();
    tabs.render({});
    assert.equal(backgrounds.get("swarm") === "selected", selected, JSON.stringify({hidden, installed}));
  }
});

test("Raven's Rest appears only with both files and rechecks on click", async () => {
  const { default: Tabs } = await ready;
  async function render() {
    const { tabs } = start(Tabs);
    await new Promise(resolve => setImmediate(resolve));
    clicks.clear();
    tabs.render({});
  }
  files.add("/app/mods/ravens-rest/mod.json");
  await render();
  assert.ok(!clicks.has("overview"));
  files.add("/app/mods/ravens-rest/main.js");
  await render();
  assert.ok(clicks.has("overview"));
  await clicks.get("overview")();
  files.clear();
  await clicks.get("overview")();
  assert.deepEqual(opened, [{ mod: "ravens-rest", kind: "dialog", width: 1, height: 1 }]);
});

test("paths shorten only under the terminal machine's home", async () => {
  await ready;
  const { folder } = await import("../card.js");
  assert.equal(folder("/home/ubuntu/workspaces/a", "/home/ubuntu"), "~/workspaces/a");
  assert.equal(folder("/home/ubuntu", "/home/ubuntu"), "~");
  assert.equal(folder("/home/ubuntu2/a", "/home/ubuntu"), "/home/ubuntu2/a");
  assert.equal(folder("C:\\Users\\Me\\src", "C:\\Users\\Me"), "~/src");
  assert.equal(folder("/srv/a", null), "/srv/a");
});

test("the tab bar looks up the remote home once per machine", async () => {
  const { default: Tabs } = await ready;
  const tabs = new Tabs(), jobs = [];
  const cx = { notify() {}, spawn(fn) { jobs.push(fn(cx)); } };
  const cwd = "/home/ubuntu/workspaces/app";
  assert.equal(tabs.cwdLabel(cwd, "linux", cx), cwd);
  await Promise.all(jobs);
  assert.equal(tabs.cwdLabel(cwd, "linux", cx), "~/workspaces/app");
  assert.deepEqual(lookups, [["pwd", "linux"]]);
});

test("the sidebar and toolbar buttons have pointer cursors", async () => {
  const { default: Brand } = await brand;
  const { default: Tabs } = await ready;
  const tabs = new Tabs();
  tabs.screens = [{ id: "overview", title: "Overview", icon: "raven.svg" }];
  pointers.clear();
  new Brand().render();
  tabs.render({});
  for (const id of ["palette", "search", "sort", "sidebar-toggle", "overview", "active-tab-chooser",
    "swarm", "panel-project", "panel-preview"]) assert.ok(pointers.has(id), id);
});

test("the tab icon switches the focused agent between chat and terminal", async () => {
  const { default: Tabs } = await ready;
  const tabs = new Tabs();
  tabs.syncPanel = () => {};
  workspace = [{ id: "s", active: true, tabs: [{ id: "a", active: true }] }];
  const shell = { tab: "a", pane: "p", terminal: "t1", program: { name: "Shell", icon: "shell.svg" } };
  activePanes = [shell];
  clicks.clear();
  tabs.render({});
  assert.ok(!clicks.has("chat-toggle"));
  activePanes.push({ tab: "a", terminal: "t2", program: { agent: true, name: "Claude" } },
    { tab: "a", terminal: "t3", pane: "p3", focused: true, program: { agent: true, name: "Codex", icon: "codex.png" } });
  labels.length = 0;
  tabs.render({});
  assert.ok(labels.includes("Codex") && !labels.includes("Chat"));
  const hover = on => {
    hovers.get("active-tab-picker")(on, { notify() {} });
    icons.length = 0;
    tabs.render({});
  };
  hover(true);
  assert.ok(icons.includes("mods/shepherd-tabs/chat.svg") && !icons.includes("codex.png"));
  assert.ok(pointers.has("chat-toggle"));
  clicks.get("chat-toggle")();
  assert.deepEqual(shared("shepherd.chat"), { a: "t3" });
  tabs.rowWidth = 600;
  clicks.clear();
  icons.length = 0;
  tabs.render({});
  assert.ok(icons.includes("mods/workspace-chrome/terminal.svg"));
  hover(false);
  assert.ok(icons.includes("codex.png") && !icons.includes("mods/workspace-chrome/terminal.svg"));
  assert.equal(backgrounds.get("chat-toggle"), "selected");
  clicks.get("chat-toggle")();
  assert.deepEqual(shared("shepherd.chat"), {});
  assert.deepEqual(commands.at(-1), ["pane.focus", { pane: "p3" }]);
});
