import test from "node:test";
import assert from "node:assert/strict";
import { mockHost, View, elements } from "../support/host.mjs";

export { View };
export const { div, h_flex, v_flex, svg, image } = elements();
export const TextView = div, TextareaState = { new: () => ({ on() {}, set_value() {}, value: () => "", focus() {} }) }, Textarea = div, ScrollHandle = { new: () => ({}) }, Popover = div;
export const agents = () => [], terminals = () => [], panes = () => [], spaces = () => [];
export const layout = () => null, hc = async () => ({ code: 0, stdout: "" }), exec = async () => ({ code: 0, stdout: "" });
export const theme = () => ({}), shared = () => ({}), settings = () => ({}), window = () => ({ platform: "linux" });
export const home = () => "/home/user", appHome = () => "/tmp/herdr-app", nextCommand = async () => new Promise(() => {});
export const notify = () => {}, checking = () => true;

let Chat;

test.before(async () => {
  const mock = mockHost(import.meta.url);
  ({ default: Chat } = await import("../../mods/shepherd-chat/main.js"));
  mock.deregister();
});

test("shepherd-chat caps history at 600 items and expires evicted tool results", () => {
  const chat = new Chat();
  const s = { items: [], results: new Map(), open: new Set() };
  for (let i = 0; i < 700; i++) {
    const id = `id-${i}`;
    chat.take(s, [{ k: "tool", id }, { k: "result", of: id, text: `out-${i}` }]);
  }
  assert.equal(s.items.length, 600);
  assert.equal(s.results.has("id-0"), false);
  assert.equal(s.results.has("id-699"), true);
});
