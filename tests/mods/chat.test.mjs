import test from "node:test";
import assert from "node:assert/strict";
import { mockHost, View, elements } from "../support/host.mjs";

const execCalls = [];
const notifications = [];
let execResult = { code: 0, stdout: '{"ok":true}', stderr: "" };

export { View };
export const { div, h_flex, v_flex, svg, image } = elements();
export const TextView = div, TextareaState = { new: () => ({ on() {}, set_value() {}, value: () => "", focus() {} }) }, Textarea = div, ScrollHandle = { new: () => ({}) }, Popover = div;
export const agents = () => [], terminals = () => [], panes = () => [], spaces = () => [];
export const layout = () => null, hc = async () => ({ code: 0, stdout: "" });
export const exec = async (...args) => { execCalls.push(args); return execResult; };
export const theme = () => ({ background: "#111", foreground: "#eee", muted: "#999", dim: "#666", border: "#333", hover: "#222", accent: "#5b8def", blocked: "#d9649a", input: "#444" });
export const shared = () => ({}), settings = () => ({}), window = () => ({ platform: "linux" });
export const home = () => "/home/user", appHome = () => "/tmp/herdr-app", nextCommand = async () => new Promise(() => {});
export const notify = (n) => notifications.push(n), checking = () => true;

let Chat;

test.before(async () => {
  const mock = mockHost(import.meta.url);
  ({ default: Chat } = await import("../../mods/shepherd-chat/main.js"));
  mock.deregister();
});

const cx = {
  spawn(fn) { fn(cx); },
  notify() {},
};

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

test("shepherd-chat dispatches respond and cancel via shepherd act on the terminal machine", async () => {
  execCalls.length = 0;
  notifications.length = 0;
  execResult = { code: 0, stdout: '{"ok":true}', stderr: "" };
  const chat = new Chat();

  chat.respond(cx, "raccoon-sleipnir/t42", "allow", { id: "att_1", keys: ["1"] });
  chat.stop(cx, "raccoon-sleipnir/t42");
  await new Promise((r) => setTimeout(r, 10));

  assert.deepEqual(execCalls[0], ["shepherd", ["act", "t42", "respond", "allow", "--id", "att_1", "--keys", "1"], { on: "raccoon-sleipnir", timeout: 8000 }]);
  assert.deepEqual(execCalls[1], ["shepherd", ["act", "t42", "cancel"], { on: "raccoon-sleipnir", timeout: 8000 }]);
  assert.equal(notifications.length, 0);

  // Stale attention (exit code 10) surfaces a clean warning notification.
  execResult = { code: 10, stdout: '{"ok":false,"error":"stale_attention"}', stderr: "" };
  chat.respond(cx, "t42", "allow", { id: "att_old" });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(notifications.length, 1);
  assert.equal(notifications[0].title, "Prompt already changed");
});

test("shepherd-chat renders structured attention card from protocol v2 without screen scraping", () => {
  const chat = new Chat();
  const card = chat.promptCard(theme(), "raccoon-sleipnir/t42", {
    id: "att_2",
    kind: "permission",
    prompt: "Allow git push?",
    choices: [{ id: "allow", label: "Allow", keys: ["1"] }, { id: "deny", label: "Deny", keys: ["2"] }],
  });
  assert.ok(card);
  assert.equal(chat.promptCard(theme(), "raccoon-sleipnir/t42", null), null);
});
