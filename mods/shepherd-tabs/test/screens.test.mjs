import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { readFileSync } from "node:fs";

const root = JSON.parse(readFileSync(new URL("../../../layouts/Shepherd.json", import.meta.url)));
const clicks = new Map(), opened = [], commands = [];
export class View {}
export const layout = () => root, appHome = () => "/app", exists = () => true;
export const props = () => ({}), theme = props, window = props, layoutOptions = props, settings = () => ({ zoom: 1 });
export const spaces = () => [], panes = spaces, terminals = spaces, checking = () => false;
export const shared = () => null, setShared = shared, exec = shared, closeOverlay = shared, home = shared;
export const run = (...args) => commands.push(args), openOverlay = options => opened.push(options);
export const nextCommand = async () => { throw Error("end"); };
export function div() {
  let id;
  const el = new Proxy({}, { get: (_, key) => (...args) => {
    if (key === "id") id = args[0];
    if (key === "on_click") clicks.set(id, args[0]);
    if (key === "when" && args[0]) args[1](el);
    return el;
  } });
  return el;
}
export const h_flex = div, v_flex = div, svg = div, image = div;
export const HoverCard = {}, Button = {}, ScrollHandle = {};
const hook = registerHooks({ resolve(name, context, next) {
  return ["herdr", "gpui-kit", "gpui-base", "fs/promises"].includes(name)
    ? { url: import.meta.url, shortCircuit: true } : next(name, context);
} });
const ready = import("../main.js");

test("the Swarm button opens Maestro without changing the selected panel", async () => {
  const { default: Tabs } = await ready;
  hook.deregister();
  const tabs = new Tabs();
  tabs.render({});
  assert.ok(clicks.has("panel-project") && clicks.has("panel-preview"));
  commands.length = 0;
  await clicks.get("swarm")();
  assert.deepEqual(opened, [{ mod: "maestro", kind: "dialog", width: 1, height: 1 }]);
  assert.deepEqual(commands, []);
});
