import test from "node:test";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { mockHost, View, elements, clicks, nodes } from "../support/host.mjs";

const execCalls = [];
const hcCalls = [];
const notifications = [];
let execResult = { code: 0, stdout: '{"ok":true}', stderr: "" };
let hcResult = { code: 0, stdout: "", stderr: "" };
let currentLayout = null;
let currentValue = "";
let inputHandlers = {};

export { View };
export const { div, h_flex, v_flex, svg, image } = elements();
export const TextView = { markdown: div };
export const TextareaState = {
  new: () => ({
    set_auto_grow() {},
    on(ev, fn) { inputHandlers[ev] = fn; },
    set_value(v) { currentValue = v; },
    value: () => currentValue,
    selected_range: () => ({ start: currentValue.length, end: currentValue.length }),
    focus() {},
  }),
};
export const Textarea = { new: div }, ScrollHandle = { new: () => ({ scroll_to_item() {} }) }, Popover = div;
const live = [];
export const pickFiles = async () => [];
export const agents = () => [], terminals = () => live, panes = () => [], spaces = () => [];
export const layout = () => currentLayout;
export const hc = async (...args) => { hcCalls.push(args); return hcResult; };
export const exec = async (...args) => { execCalls.push(args); return execResult; };
export const watchFolder = async () => new Promise(() => {});
export const theme = () => ({ background: "#111", foreground: "#eee", muted: "#999", dim: "#666", border: "#333", hover: "#222", accent: "#5b8def", blocked: "#d9649a", input: "#444" });
let platform = "linux";
export const shared = () => ({}), settings = () => ({}), window = () => ({ platform, visible: true });
export const home = () => "/home/user", appHome = () => "/tmp/herdr-app", nextCommand = async () => new Promise(() => {});
export const notify = (n) => notifications.push(n), checking = () => true;

let Chat, readLocalJsonl, parseJsonlChunk, READER, PROGRAMS;

test.before(async () => {
  const mock = mockHost(import.meta.url);
  ({ default: Chat } = await import("../../mods/shepherd-chat/main.js"));
  ({ readLocalJsonl, parseJsonlChunk } = await import("../../mods/shepherd-chat/parser.js"));
  ({ READER, PROGRAMS } = await import("../../mods/shepherd-chat/reader.js"));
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

test("chat does not provide model, effort or permission mode controls", () => {
  const chat = new Chat();
  assert.equal(chat.setModel, undefined);
  assert.equal(chat.setMode, undefined);
  assert.equal(chat.pickerPanel, undefined);
});

test("Claude chat shows reported model, effort and mode without clickable controls", () => {
  currentLayout = { id: "conversation", active: "chat-page" };
  const address = "t1";
  live.push({ address, labels: { "shepherd.session": JSON.stringify({ model: "Demo", effort: "high" }) } });
  try {
    const chat = new Chat();
    chat.init({}, cx);
    chat.where = () => ({ address, pane: { terminal: address, program: { key: "claude" } } });
    const s = chat.use(address);
    s.kind = "claude";
    s.mode = "plan";
    nodes.clear();
    clicks.clear();
    chat.render(cx);
    assert.deepEqual([0, 1, 2].map(i => nodes.get(`info-${i}`).children[0]), ["Plan", "Demo", "high"]);
    assert.ok([0, 1, 2].every(i => !clicks.has(`info-${i}`)));
  } finally { live.length = 0; currentLayout = null; }
});

test("shepherd-chat matches agy nameless tool results in O(1) LIFO order", () => {
  const chat = new Chat();
  const s = { items: [], results: new Map(), open: new Set() };
  chat.take(s, [
    { k: "tool", id: "t1", name: "Read" },
    { k: "tool", id: "t2", name: "Grep" },
    { k: "result", of: null, text: "res2" },
    { k: "result", of: null, text: "res1" },
  ]);
  assert.equal(s.results.get("t2").text, "res2");
  assert.equal(s.results.get("t1").text, "res1");
});

test("shepherd-chat dispatches respond and cancel via shepherd act on the terminal machine", async () => {
  execCalls.length = 0;
  notifications.length = 0;
  execResult = { code: 0, stdout: '{"ok":true}', stderr: "" };
  const chat = new Chat();

  chat.respond(cx, "example-host/t42", "allow", { id: "att_1", keys: ["1"] });
  chat.stop(cx, "example-host/t42");
  await new Promise((r) => setTimeout(r, 10));

  assert.deepEqual(execCalls[0], ["shepherd", ["act", "t42", "respond", "allow", "--id", "att_1", "--keys", "1"], { on: "example-host", timeout: 8000 }]);
  assert.deepEqual(execCalls[1], ["shepherd", ["act", "t42", "cancel"], { on: "example-host", timeout: 8000 }]);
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
  const card = chat.promptCard(theme(), "example-host/t42", {
    id: "att_2",
    kind: "permission",
    prompt: "Allow git push?",
    choices: [{ id: "allow", label: "Allow", keys: ["1"] }, { id: "deny", label: "Deny", keys: ["2"] }],
  });
  assert.ok(card);
  assert.equal(chat.promptCard(theme(), "example-host/t42", null), null);
});

test("typing normal prose only triggers a single notify when canSend flips", () => {
  inputHandlers = {};
  currentValue = "";
  const chat = new Chat();
  let notifies = 0;
  const countCx = { spawn(fn) { fn(countCx); }, notify() { notifies++; } };
  chat.init({}, countCx);
  chat.use("t1");
  notifies = 0;

  const msg = "Hello agent, please optimize this hot path for native speed!";
  for (let i = 1; i <= msg.length; i++) {
    currentValue = msg.slice(0, i);
    inputHandlers.change({}, countCx);
  }
  assert.equal(notifies, 1);

  // Clearing the input flips canSend back to false: 1 more notify.
  currentValue = "";
  inputHandlers.change({}, countCx);
  assert.equal(notifies, 2);
});

test("send dispatches directly via hc send without spawning shepherd act", async () => {
  inputHandlers = {};
  hcCalls.length = 0;
  execCalls.length = 0;
  const chat = new Chat();
  chat.init({}, cx);
  const s = chat.use("t9");
  currentValue = "ship it";
  s.path = "/tmp/fake.jsonl";
  s.located = Date.now();
  s.busy = true; // prevent poll from running in this unit test
  chat.send(cx);
  await new Promise((r) => setTimeout(r, 10));

  assert.deepEqual(hcCalls[0], [["send", "t9", "ship it"]]);
  assert.equal(execCalls.length, 0);
});

test("readLocalJsonl matches jq reader output across incremental appends, partial lines, and fallback fs", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "shepherd-chat-parser-"));
  const file = path.join(dir, "claude.jsonl");
  try {
    const initial = [
      JSON.stringify({ type: "permission-mode", permissionMode: "plan" }),
      JSON.stringify({ type: "user", uuid: "u1", timestamp: "2026-12-26T00:00:00Z", message: { content: "<system-reminder>hi</system-reminder>Fix bug" } }),
      JSON.stringify({ type: "assistant", uuid: "a1", timestamp: "2026-12-26T00:00:01Z", message: { content: [{ type: "text", text: "On it." }, { type: "tool_use", id: "tu1", name: "Bash", input: { command: "ls" } }] } }),
      JSON.stringify({ type: "user", uuid: "u2", timestamp: "2026-12-26T00:00:02Z", message: { content: [{ type: "tool_result", tool_use_id: "tu1", is_error: false, content: "ok" }] } }),
    ].join("\n") + "\n";
    await fs.writeFile(file, initial);

    const jsOut = await readLocalJsonl(fs, file, 0, 4000000, "claude");
    const jqOut = JSON.parse(execFileSync("sh", ["-c", READER, "sh", file, "0", "4000000", PROGRAMS.claude], { encoding: "utf8" }));
    assert.deepEqual(jsOut, jqOut);

    // Partial trailing line must wait for its terminating newline.
    const partial = JSON.stringify({ type: "assistant", uuid: "a2", timestamp: "2026-12-26T00:00:03Z", message: { content: [{ type: "text", text: "Done." }] } });
    await fs.appendFile(file, partial);
    const mid = await readLocalJsonl(fs, file, jsOut.end, 4000000, "claude");
    assert.equal(mid.items.length, 0);
    assert.equal(mid.end, jsOut.end);

    // Completing the line yields the new item.
    await fs.appendFile(file, "\n");
    const inc = await readLocalJsonl(fs, file, mid.end, 4000000, "claude");
    assert.equal(inc.items.length, 1);
    assert.equal(inc.items[0].text, "Done.");

    // Minimal fs shim (readFile only, no stat/open) produces identical results.
    const minFs = { readFile: (p) => fs.readFile(p) };
    const shimOut = await readLocalJsonl(minFs, file, 0, 4000000, "claude");
    assert.equal(shimOut.items.length, jsOut.items.length + 1);
    assert.equal(shimOut.end, inc.end);

    // Truncated file triggers reset.
    await fs.writeFile(file, "");
    const resetOut = await readLocalJsonl(fs, file, inc.end, 4000000, "claude");
    assert.equal(resetOut.reset, true);
    assert.equal(resetOut.end, 0);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("parseJsonlChunk parses codex, copilot, and agy transcripts", () => {
  const codex = parseJsonlChunk("codex", [
    JSON.stringify({ type: "event_msg", timestamp: "t1", payload: { type: "item_completed", item: { type: "UserMessage", id: "1", content: [{ type: "text", text: "hi" }] } } }),
    JSON.stringify({ type: "event_msg", timestamp: "2026-12-30T01:00:00Z", payload: { type: "token_count", info: { model_context_window: 212000, last_token_usage: { input_tokens: 200, total_tokens: 112000 }, total_token_usage: { input_tokens: 200, cached_input_tokens: 100 } } } }),
  ].join("\n"));
  assert.equal(codex.length, 2);
  assert.equal(codex[0].k, "user");
  assert.deepEqual(codex[1], { k: "usage", ctx: 50, cache: 50, ts: "2026-12-30T01:00:00Z" });

  const copilot = parseJsonlChunk("copilot", JSON.stringify({ type: "user.message", id: "c1", timestamp: "t1", data: { content: "hello" } }));
  assert.equal(copilot[0].text, "hello");

  const agy = parseJsonlChunk("agy", JSON.stringify({ type: "USER_INPUT", step_index: 3, created_at: "t1", content: "<USER_REQUEST>\nfast chat\n</USER_REQUEST>" }));
  assert.equal(agy[0].text, "fast chat");
});

test("Codex local and remote transcript readers agree on usage and timestamp", async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "shepherd-codex-reader-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, "rollout.jsonl");
  await fs.writeFile(file, JSON.stringify({ type: "event_msg", timestamp: "2026-12-30T01:00:00Z", payload: {
    type: "token_count", info: { model_context_window: 212000, last_token_usage: { total_tokens: 112000 },
      total_token_usage: { input_tokens: 200, cached_input_tokens: 100 } },
  } }) + "\n");
  const js = await readLocalJsonl(fs, file, 0, 4000000, "codex");
  const jq = JSON.parse(execFileSync("sh", ["-c", READER, "sh", file, "0", "4000000", PROGRAMS.codex], { encoding: "utf8" }));
  assert.deepEqual(js, jq);
});

test("failed sends keep text and files without overwriting a newer draft", async () => {
  const chat = new Chat();
  chat.init({}, cx);
  const s = chat.use("t1");
  s.attach = [{ path: "/tmp/notes", name: "notes" }];
  currentValue = "first";
  hcResult = { code: 1, stderr: "offline" };
  chat.send(cx);
  currentValue = "second";
  await new Promise(resolve => setImmediate(resolve));
  chat.take(s, [{ k: "user", id: "other", text: "first", ts: new Date().toISOString() }]);
  assert.equal(currentValue, "second");
  assert.equal(s.failed[0].text, "first");
  assert.equal(s.failed[0].attach[0].name, "notes");
  assert.equal(s.pending.length, 0);
  hcResult = { code: 0, stdout: "" };
});

test("Codex App Server sends through the agent machine and never types into its terminal", async () => {
  const chat = new Chat();
  chat.init({}, cx);
  const s = chat.use("remote/t4");
  s.server = "1234567890abcdef";
  s.actions = ["send"];
  s.busy = true;
  currentValue = "hello";
  hcCalls.length = execCalls.length = 0;
  execResult = { code: 0, stdout: '{"ok":true}' };
  chat.send(cx);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(hcCalls.length, 0);
  assert.deepEqual(execCalls[0][1].slice(0, 4), ["chat", "rpc", "t4", s.server]);
  assert.equal(execCalls[0][2].on, "remote");
});

test("switching tabs preserves drafts and stale Stop and Allow buttons cannot act on the next turn", () => {
  currentLayout = { id: "conversation", active: "chat-page" };
  live.push({ address: "t7", labels: { "shepherd.chat-server": "0123456789abcdef" } });
  const chat = new Chat();
  chat.init({}, cx);
  chat.where = () => ({ address: "t7" });
  const s = chat.use("t7");
  currentValue = "draft";
  s.attach.push({ name: "file" });
  s.turn = "first";
  s.agent = { name: "OpenCode", protocol: "ACP" };
  s.actions = ["stop"];
  s.request = { id: 1, detail: "pwd", choices: [{ id: "once", label: "Allow once" }] };
  chat.use("t8");
  assert.equal(currentValue, "");
  chat.render(cx);
  assert.equal(currentValue, "draft");
  assert.equal(s.attach.length, 1);
  assert.ok(nodes.has("stop"));
  assert.ok(nodes.has("approval-once"));
  s.turn = "second";
  execCalls.length = 0;
  clicks.get("stop")({}, cx);
  clicks.get("approval-once")({}, cx);
  assert.equal(execCalls.length, 0);
  live.length = 0;
  currentLayout = null;
});

test("the server controls available actions and an unavailable send keeps the draft", async () => {
  currentLayout = { id: "conversation", active: "chat-page" };
  live.push({ address: "t8", labels: { "shepherd.chat-server": "0123456789abcdef" } });
  const chat = new Chat();
  chat.init({}, cx);
  chat.where = () => ({ address: "t8" });
  const s = chat.use("t8");
  currentValue = "keep this";
  const page = { agent: { name: "Sample", protocol: "ACP" }, items: [], actions: [], rev: 1 };
  chat.rpc = async () => page;
  await chat.refreshServer(s);
  nodes.clear();
  clicks.clear();
  chat.render(cx);
  assert.equal(clicks.has("send"), false);
  assert.equal(nodes.has("stop"), false);
  chat.send(cx);
  assert.equal(currentValue, "keep this");
  page.actions = ["send"];
  page.rev++;
  await chat.refreshServer(s);
  chat.render(cx);
  assert.ok(clicks.has("send"));
  live.length = 0;
  currentLayout = null;
});

test("Codex locates the sole user rollout among open review and subagent files", async t => {
  const { LOCATE } = await import("../../mods/shepherd-chat/reader.js");
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "chat sessions "));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const sessions = path.join(dir, "sessions");
  await fs.mkdir(sessions);
  await fs.writeFile(path.join(dir, "lsof"), '#!/bin/sh\nprintf "%s\\n" "$OPEN_FILES"\n', { mode: 0o755 });
  await fs.writeFile(path.join(dir, "pgrep"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  const rollout = async (id, meta) => {
    const file = path.join(sessions, "rollout-" + id + ".jsonl");
    const header = JSON.stringify({ type: "session_meta", payload: { id, ...meta } });
    await fs.writeFile(file, header + "\n" + JSON.stringify({ type: "event_msg" }) + "\n");
    return file;
  };
  const locate = (...files) => execFileSync("sh", ["-c", LOCATE.codex, "sh", "99999999"], {
    encoding: "utf8",
    env: { ...process.env, PATH: dir + ":" + process.env.PATH, OPEN_FILES: files.map(f => "n" + f).join("\n") },
  }).trim();
  const main = await rollout("main", { source: "cli", thread_source: "user" });
  const review = await rollout("review", { source: { subagent: { other: "guardian" } }, thread_source: "guardian_review", parent_thread_id: "main" });
  const child = await rollout("child", { source: { subagent: { thread_spawn: {} } } });
  const second = await rollout("second", { source: "cli" });
  assert.equal(locate(review, main, child, main), main);
  assert.equal(locate(main, second, review), "");
  assert.equal(locate(child), "");
  assert.equal(locate(review), "");
  assert.equal(locate(second), second);
  assert.equal(locate(), "");
});

test("Chat leaves the title to the toolbar and shows the destination in the composer", () => {
  currentLayout = { id: "conversation", active: "chat-page" };
  const address = "remote/t1";
  live.push({ address });
  try {
    const chat = new Chat();
    chat.init({}, cx);
    chat.where = () => ({ address, pane: { terminal: address, cwd: "/project" } });
    nodes.clear();
    chat.render(cx);
    assert.equal(nodes.has("chat-head"), false);
    assert.ok(nodes.get("chat-target").children.includes(address));
  } finally { live.length = 0; currentLayout = null; }
});

test("pasting a screenshot stays with the original tab even if the user switches", async () => {
  const chat = new Chat();
  chat.init({}, cx);
  const s = chat.use("t1");
  const tasks = [];
  const context = { notify() {}, spawn(fn) { tasks.push(fn(context)); } };
  platform = "windows";
  execResult = { code: 0, stdout: "C:\\Users\\Test\\my shot.png\r\n" };
  inputHandlers.paste_other({}, context);
  currentValue = "wait for image";
  chat.send(context);
  assert.equal(currentValue, "wait for image");
  chat.use("t2");
  while (tasks.length) await tasks.shift();
  assert.equal(chat.s.attach.length, 0);
  assert.equal(s.attach.length, 1);
  platform = "linux";
  assert.ok(s.attach[0].image);
  assert.equal(s.attach[0].name, "my shot.png");
});

test("remote images use the uploaded path and keep their preview after the server echoes the turn", async () => {
  const chat = new Chat();
  chat.init({}, cx);
  const s = chat.use("remote/t5");
  s.server = "1234567890abcdef";
  s.agent = { images: true };
  s.actions = ["send"];
  s.busy = true;
  const image = { path: "C:\\Pictures\\photo.png" };
  s.attach.push({ path: image.path, name: "photo.png", image });
  currentValue = "describe this";
  hcCalls.length = 0;
  hcResult = { code: 0, stdout: '{"path":"/remote/photo.png"}' };
  let sent;
  chat.rpc = async (_, request) => { sent = request; return { accepted: "turn-1" }; };
  chat.send(cx);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(hcCalls, [[["put", "remote/t5", image.path, "--json"]]]);
  assert.deepEqual(sent, { op: "send", text: "describe this", images: ["/remote/photo.png"] });
  chat.rpc = async () => ({ rev: 1, items: [{ id: "u", k: "user", turn: "turn-1", text: "[attachment]" }] });
  await chat.refreshServer(s);
  assert.deepEqual(s.items[0].images, [image]);
  assert.equal(s.items[0].text, "describe this");
  hcResult = { code: 0, stdout: "" };
});

test("Linux clipboard accepts PNG or local file URIs and preserves spaces", async t => {
  const { pasteFiles } = await import("../../mods/shepherd-chat/helpers.js");
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "clip test "));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const dest = path.join(dir, "paste.png");
  platform = "linux";
  execResult = { code: 0, stdout: "file:///home/user/my%20image.png\r\nfile://other/ignored\r\n" };
  assert.deepEqual(await pasteFiles(dest), ["/home/user/my image.png"]);
  const [cmd, args] = execCalls.at(-1);
  await fs.writeFile(path.join(dir, "wl-paste"), '#!/bin/sh\ntest "$3" = image/png && printf "png bytes"\n', { mode: 0o755 });
  const env = { ...process.env, WAYLAND_DISPLAY: "test", PATH: dir + ":" + process.env.PATH };
  execResult = { code: 0, stdout: execFileSync(cmd, args, { env, encoding: "utf8" }) };
  assert.deepEqual(await pasteFiles(dest), [dest]);
  assert.equal(await fs.readFile(dest, "utf8"), "png bytes");
});

test("a cached screenshot has a working thumbnail path and can be removed from the composer", async t => {
  const dir = path.join(appHome(), "data/shepherd-chat/files");
  await fs.mkdir(dir, { recursive: true });
  const file = path.join(dir, randomUUID() + ".png");
  t.after(() => fs.unlink(file));
  const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
  await fs.writeFile(file, Buffer.from(png, "base64"));
  const chat = new Chat();
  chat.init({}, cx);
  const s = chat.use("t9");
  const image = { path: file };
  let ready;
  chat.cacheImage(image, { spawn(fn) { ready = fn(cx); } });
  await ready;
  assert.equal(path.join(appHome(), image.thumbnail.rel), file);
  assert.equal(image.thumbnail.w, 1);
  assert.equal(image.thumbnail.h, 1);
  currentLayout = { id: "conversation", active: "chat-page" };
  live.push({ address: "t9" });
  t.after(() => { currentLayout = null; live.length = 0; });
  s.attach.push({ path: file, name: "photo.png", image });
  chat.where = () => ({ address: "t9" });
  chat.render(cx);
  assert.ok(nodes.has("att-img-0"));
  clicks.get("att-x-0")({}, { ...cx, stop_propagation() {} });
  assert.equal(s.attach.length, 0);
});

test("Copilot readers keep the main agent's usage and leave absent cache data blank", async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "shepherd-copilot-reader-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, "events.jsonl");
  const timestamp = "2026-12-30T01:00:00Z";
  const main = { type: "session.usage_record", timestamp, data: { usage: { model: "primary", inputTokens: 30, maxPromptTokens: 100 } } };
  const child = { ...main, data: { usage: { model: "child", inputTokens: 90, maxPromptTokens: 100 } } };
  await fs.writeFile(file, [main, { ...child, agentId: "one" }, { ...child, parentAgentId: "two" }]
    .map(row => JSON.stringify(row)).join("\n") + "\n");
  const js = await readLocalJsonl(fs, file, 0, 4000000, "copilot");
  const jq = JSON.parse(execFileSync("sh", ["-c", READER, "sh", file, "0", "4000000", PROGRAMS.copilot], { encoding: "utf8" }));
  assert.deepEqual(js, jq);
  assert.deepEqual(js.items, [{ k: "usage", ctx: 30, cache: null, ts: timestamp }, { k: "settings", model: "primary" }]);
});
