import { test } from "node:test";
import assert from "node:assert/strict";
import { mockHost, clicks, elements } from "../../../test-support/host.mjs";

const store = new Map(), order = [];
export { View } from "../../../test-support/host.mjs";
export const InputState = {}, Input = {}, keys = () => [];
let popup = {}, reads = 0;
const labels = [];
export const { div, h_flex, v_flex, svg, image } = elements(text => labels.push(text));
const cards = new Map();
export const HoverCard = { new(id) {
  const card = div();
  cards.set(id, card);
  return card;
} };
export const agents = () => [{ address: "t1", tab: "x", pane: "p", status: "working", program: { agent: true, name: "Codex" } }];
export const terminals = () => [{ address: "t1", state: "live" }, { address: "t2", parent: "t1", state: "live", status: "blocked" }];
export const panes = () => (reads++, [{ pane: "p", tab: "x", terminal: "t1", program: { agent: true } }, { pane: "q", tab: "x", terminal: "t3" }]);
export const spaces = () => [{ id: "a", name: "Space", tabs: [{ id: "x", name: "Tab" }] }];
export const machines = () => [], shared = key => store.get(key), setShared = (k,v) => store.set(k,v);
export const setAgentOrder = ids => order.push(ids);
export const theme = () => ({}), props = () => popup, window = theme, layoutOptions = theme;
export const layout = () => null, focused = layout, home = layout, run = layout, hc = layout, exec = layout;
const overlays = [];
export const openOverlay = options => overlays.push(options);
export const closeOverlay = layout, watchFolder = layout, notify = layout;
globalThis.localStorage = { getItem: () => null, removeItem() {}, setItem() {} };
const mock = mockHost(import.meta.url);
const ready = import("../main.js");
const menu = import("../../shepherd-menu/main.js");

test("the workspace sidebar renders its default, priority and grouped views", async () => {
  const { default: Agents } = await ready;
  await menu;
  mock.deregister();
  const cx = { timer: { every() {} }, spawn() {}, notify() {} };
  const view = new Agents();
  view.init({}, cx);
  for (const sort of [undefined, "priority", "grouped"]) {
    setShared("agents.sort", sort);
    view.render(cx);
    assert.deepEqual(order.pop(), ["t1"]);
    assert.ok(clicks.has("tm-q"));
  }
  labels.length = 0;
  const header = view.spaceHeader({}, { w: spaces()[0], cwd: "/srv/a", g: { name: "repo", branch: "topic", ahead: 1, dirty: 8 } }, []);
  assert.ok(cards.has("details-sp-a"));
  assert.notEqual(header, cards.get("details-sp-a"), "Space actions must be outside the hover card");
  const event = { ...cx, stop_propagation() {} };
  clicks.get("sp-fold-a")({}, event);
  assert.ok(view.folded.has("sp-a"));
  clicks.get("sp-new-a")({}, event);
  assert.equal(overlays.pop().mod, "new-menu");
  for (const label of ["Folder", "/srv/a", "Repository", "repo", "Branch", "topic", "Ahead", "Changed files"])
    assert.ok(labels.includes(label), label);
  popup = { sortMenu: true };
  view.render(cx);
  clicks.get("sort-priority")();
  assert.equal(shared("agents.sort"), "priority");
  popup = { snoozeMenu: { address: "t1", status: "working" } };
  view.setSnooze = (addr, s) => {
    assert.equal(addr, "t1");
    assert.equal(s.from, "working");
    assert.equal(s.until - s.at, 3600000);
  };
  view.render(cx);
  clicks.get("snooze-hour")();
  popup = {};
});

test("space colors survive reordering and new spaces take the least used color", async () => {
  const { assignColors } = await import("../spaces.js");
  store.set("space.colors", { a: "ansi6", b: "#abcdef", gone: "ansi3" });
  const color = assignColors(["c", "a", "b", "d"].map(id => ({ id })));
  assert.equal(color({}, "b"), "#abcdef");
  assert.deepEqual({ ...shared("space.colors") }, { a: "ansi6", b: "#abcdef", c: "ansi3", d: "ansi4" });
});

test("the tab menu copies every pane in display order", async () => {
  const { default: Menu } = await menu;
  popup = { tab: "tab", target: { id: "x" } };
  const view = new Menu();
  view.init({}, { focus_handle: () => ({ focus() {} }) });
  reads = 0;
  view.render({});
  let text;
  clicks.get("mi-3")({}, { write_to_clipboard: value => { text = value; } });
  assert.equal(reads, 1);
  assert.equal(text, "Tab — t1\nTab — t3");
  popup = {};
});
