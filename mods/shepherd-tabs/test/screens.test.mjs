import test from "node:test";
import assert from "node:assert/strict";
import { mockHost, clicks, elements } from "../../../test-support/host.mjs";
import { readFileSync } from "node:fs";

const root = JSON.parse(readFileSync(new URL("../../../layouts/Shepherd.json", import.meta.url)));
const opened = [], commands = [], notices = [], labels = [];
let present = true, pending;
const backgrounds = new Map();
const end = new Error("end");
export const notify = n => notices.push(n);
export { View } from "../../../test-support/host.mjs";
export const layout = () => root, appHome = () => "/app", exists = path => present && path.startsWith("/app/mods/maestro/");
export const props = () => ({}), theme = () => ({ selected: "selected" }), window = props, layoutOptions = props, settings = () => ({ zoom: 1 });
export const spaces = () => [], panes = spaces, terminals = spaces, checking = () => false;
export const shared = () => null, setShared = shared, exec = shared, closeOverlay = shared, home = shared;
export const run = (...args) => commands.push(args), openOverlay = options => opened.push(options);
export const nextCommand = async () => {
  if (!pending) throw end;
  const command = pending;
  pending = null;
  return command;
};
export const watchFolder = () => new Promise(() => {});
export const { div, h_flex, v_flex, svg, image } = elements(label => labels.push(label), (id, color) => backgrounds.set(id, color));
export const HoverCard = {}, Button = {}, ScrollHandle = {};
const hook = mockHost(import.meta.url, "fs/promises");
const ready = import("../main.js");

test("Maestro follows Chat and toggles independently of Project and Preview", async () => {
  const { default: Tabs } = await ready;
  hook.deregister();
  const tabs = new Tabs();
  tabs.chatTarget = () => ({ chat: false });
  tabs.render({});
  assert.ok(!clicks.has("overview"));
  assert.deepEqual(labels.slice(-4), ["Project", "Preview", "Chat", "Maestro"]);
  commands.length = 0;
  await clicks.get("swarm")();
  assert.deepEqual(commands, [["layout.toggle", { id: "maestro" }]]);
  assert.deepEqual(opened, []);
  labels.length = 0;
  tabs.rowWidth = 600;
  tabs.render({});
  assert.ok(!labels.includes("Maestro"));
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
