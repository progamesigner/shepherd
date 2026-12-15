import { test } from "node:test";
import { registerHooks } from "node:module";
import assert from "node:assert/strict";

export class View {}
export const div = () => {}, svg = div, image = div, v_flex = div, h_flex = div;
export const TextView = div, TextareaState = div, Textarea = div, ScrollHandle = div, Popover = div;
export const agents = div, terminals = div, panes = div, spaces = div, layout = div, hc = div, exec = div;
export const theme = div, shared = div, settings = div, window = div, home = div, appHome = div;
export const nextCommand = div, notify = div, checking = div;
const hooks = registerHooks({ resolve(name, context, next) {
  return ["herdr", "gpui-kit", "gpui-base"].includes(name)
    ? { url: import.meta.url, shortCircuit: true } : next(name, context);
} });
const ready = import("../main.js");

test("tool results and expanded rows expire with the 600-message history", async () => {
  const { default: Chat } = await ready;
  hooks.deregister();
  const chat = new Chat(), s = { items: [], results: new Map(), open: new Set() };
  for (let i = 0; i < 2000; i++) {
    const id = String(i);
    s.open.add(id);
    s.open.add("grp-" + id);
    chat.take(s, [{ k: "tool", id }, { k: "result", of: i % 2 ? id : null, text: "output" + id }]);
  }
  chat.take(s, [{ k: "result", of: "1", text: "late" }]);
  assert.equal(s.items.length, 600);
  assert.equal(s.results.size, 600);
  assert.equal(s.open.size, 1200);
  for (const { id } of s.items) {
    assert.equal(s.results.get(id).text, "output" + id);
    assert.ok(s.open.has(id) && s.open.has("grp-" + id));
  }
});

test("concurrent thumbnail requests share work and release the lookup after completion", async () => {
  const { default: Chat } = await ready;
  const chat = new Chat(), work = [];
  chat.images = new Map();
  const cx = { spawn: task => work.push(task), notify() {} };
  const a = { path: "/missing-shepherd-thumbnail.png" }, b = { ...a };
  chat.cacheImage(a, cx);
  chat.cacheImage(b, cx);
  assert.equal(work.length, 1);
  await work[0](cx);
  assert.equal(chat.images.size, 0);
  assert.equal(a.thumbnail, b.thumbnail);
  assert.equal(a.thumbnail.failed, true);
});

test("switching chats preserves drafts and evicts the least recently displayed session", async () => {
  const { default: Chat } = await ready;
  const chat = new Chat();
  chat.sessions = new Map();
  let text;
  chat.input = { value: () => text, set_value: value => { text = value; } };
  chat.use("first");
  text = "draft";
  for (let i = 1; i < 8; i++) chat.use("t" + i);
  chat.use("first");
  assert.equal(text, "draft");
  chat.use("new");
  assert.equal(chat.sessions.size, 8);
  assert.ok(!chat.sessions.has("t1") && chat.sessions.has("first"));
});
