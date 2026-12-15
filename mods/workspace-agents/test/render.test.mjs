import { test } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

const store = new Map(), order = [];
export class View {}
const el = new Proxy({}, { get: (_, key) => (...args) => {
  if (key === "when" && args[0]) args[1](el);
  return el;
} });
export const div = () => el, svg = div, image = div, h_flex = div, v_flex = div;
export const agents = () => [{ address: "t1", tab: "x", pane: "p", status: "working", program: { agent: true, name: "Codex" } }];
export const terminals = () => [{ address: "t1", state: "live" }, { address: "t2", parent: "t1", state: "live", status: "blocked" }];
export const panes = () => [{ pane: "p", tab: "x", terminal: "t1", program: { agent: true } }];
export const spaces = () => [{ id: "a", name: "Space", tabs: [{ id: "x", name: "Tab" }] }];
export const machines = () => [], shared = key => store.get(key), setShared = (k,v) => store.set(k,v);
export const setAgentOrder = ids => order.push(ids);
export const theme = () => ({}), props = theme, window = theme, layoutOptions = theme;
export const layout = () => null, focused = layout, home = layout, run = layout, hc = layout, exec = layout;
export const openOverlay = layout, closeOverlay = layout, watchFolder = layout, notify = layout;
globalThis.localStorage = { getItem: () => null, removeItem() {}, setItem() {} };
const mock = registerHooks({ resolve(name, context, next) {
  return ["herdr", "gpui-kit", "gpui-base"].includes(name)
    ? { url: import.meta.url, shortCircuit: true } : next(name, context);
} });
const ready = import("../main.js");

test("the workspace sidebar renders its default, priority and grouped views", async () => {
  const { default: Agents } = await ready;
  mock.deregister();
  const cx = { timer: { every() {} }, spawn() {}, notify() {} };
  const view = new Agents();
  view.init({}, cx);
  for (const sort of [undefined, "priority", "grouped"]) {
    setShared("agents.sort", sort);
    view.render(cx);
    assert.deepEqual(order.pop(), ["t1"]);
  }
});

test("space colors survive reordering and new spaces take the least used color", async () => {
  const { assignColors } = await import("../spaces.js");
  store.set("space.colors", { a: "ansi6", b: "#abcdef", gone: "ansi3" });
  const color = assignColors(["c", "a", "b", "d"].map(id => ({ id })));
  assert.equal(color({}, "b"), "#abcdef");
  assert.deepEqual({ ...shared("space.colors") }, { a: "ansi6", b: "#abcdef", c: "ansi3", d: "ansi4" });
});
