import test from "node:test";
import assert from "node:assert/strict";
import { mockHost, clicks, elements } from "../../../test-support/host.mjs";
import { readFileSync } from "node:fs";

const root = JSON.parse(readFileSync(new URL("../../../layouts/Shepherd.json", import.meta.url)));
const opened = [], commands = [];
export { View } from "../../../test-support/host.mjs";
export const layout = () => root, appHome = () => "/app", exists = () => true;
export const props = () => ({}), theme = props, window = props, layoutOptions = props, settings = () => ({ zoom: 1 });
export const spaces = () => [], panes = spaces, terminals = spaces, checking = () => false;
export const shared = () => null, setShared = shared, exec = shared, closeOverlay = shared, home = shared;
export const run = (...args) => commands.push(args), openOverlay = options => opened.push(options);
export const nextCommand = async () => { throw Error("end"); };
export const { div, h_flex, v_flex, svg, image } = elements();
export const HoverCard = {}, Button = {}, ScrollHandle = {};
const hook = mockHost(import.meta.url, "fs/promises");
const ready = import("../main.js");

test("the Swarm button opens Maestro without changing the selected panel", async () => {
  const { default: Tabs } = await ready;
  hook.deregister();
  const tabs = new Tabs();
  tabs.render({});
  assert.ok(!clicks.has("overview"));
  assert.ok(clicks.has("panel-project") && clicks.has("panel-preview"));
  commands.length = 0;
  await clicks.get("swarm")();
  assert.deepEqual(opened, [{ mod: "maestro", kind: "dialog", width: 1, height: 1 }]);
  assert.deepEqual(commands, []);
});
