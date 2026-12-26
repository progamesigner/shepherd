import test from "node:test";
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { CodexChat } from "../../cli/chat-codex.mjs";
import { AcpChat } from "../../cli/chat-acp.mjs";

test("App Server keeps one reply per item, rejects stale actions and scopes approvals", async () => {
  const writes = [];
  const states = [];
  const chat = new CodexChat(msg => writes.push(msg), state => states.push(state));
  const push = (method, params, id) => chat.receive({ method, params: { threadId: "a", turnId: "t", ...params }, id });
  chat.thread = "a";
  push("turn/started", { turn: { id: "t" } });
  push("item/agentMessage/delta", { itemId: "reply", delta: "hello" });
  const since = chat.rev;
  push("item/agentMessage/delta", { itemId: "reply", delta: "!" });
  push("item/agentMessage/delta", { threadId: "b", itemId: "other", delta: "wrong" });
  const page = await chat.action({ op: "read", since });
  assert.deepEqual(page.items.map(it => it.text), ["hello!"]);
  push("item/completed", { item: { type: "agentMessage", id: "reply", text: "final" } });
  assert.equal(chat.items.size, 1);
  assert.equal(chat.items.get("reply").text, "final");
  push("item/commandExecution/requestApproval", { command: "pwd" }, 0);
  await assert.rejects(chat.action({ op: "stop", turn: "old" }));
  await assert.rejects(chat.action({ op: "answer", turn: "t", id: 1, decision: "accept" }));
  assert.deepEqual(writes, []);
  const answer = { op: "answer", turn: "t", id: 0, decision: "decline" };
  await chat.action(answer);
  await assert.rejects(chat.action(answer));
  assert.deepEqual(writes.pop(), { id: 0, result: { decision: "decline" } });
  const stopping = chat.action({ op: "stop", turn: "t" });
  const stop = writes.pop();
  assert.equal(stop.method, "turn/interrupt");
  assert.deepEqual(stop.params, { threadId: "a", turnId: "t" });
  chat.receive({ id: stop.id, result: {} });
  await stopping;
  push("turn/completed", { turn: { id: "t", status: "interrupted" } });
  assert.deepEqual(states, ["working", "blocked", "working", "idle"]);
  assert.equal(chat.turn, null);
});

test("chat CLI connects a fresh thread to one terminal over a private socket", { timeout: 10000 }, async t => {
  const home = mkdtempSync(join(tmpdir(), "sc-"));
  const cli = fileURLToPath(new URL("../../cli/shepherd.mjs", import.meta.url));
  const env = { ...process.env, HOME: home, PATH: home + ":" + process.env.PATH, HC_TERMINAL_ID: "t4" };
  writeFileSync(join(home, "hc"), '#!/bin/sh\necho "$3" > "$HOME/label"\n', { mode: 0o755 });
  writeFileSync(join(home, "codex"), `#!/usr/bin/env node
const send = msg => console.log(JSON.stringify(msg));
require("node:readline").createInterface({ input: process.stdin }).on("line", line => {
  const {id, method, params} = JSON.parse(line);
  if (method === "initialize") send({id, result: {}});
  if (method === "thread/start") send({id, result: {thread: {id: "a"}, model: "test"}});
  if (method === "turn/start") {
    const turn = {id: "t"};
    send({method: "turn/started", params: {threadId: params.threadId, turn}});
    send({method: "item/started", params: {threadId: params.threadId, turnId: "t",
      item: {id: "msg", type: "userMessage", content: params.input}}});
    send({id, result: {turn}});
  }
});`, { mode: 0o755 });
  const child = spawn(process.execPath, [cli, "chat", "codex"], { env });
  t.after(() => { child.kill(); rmSync(home, { recursive: true, force: true }); });
  for await (const chunk of child.stdout.iterator({ destroyOnReturn: false })) {
    if (chunk.toString().includes("Open Chat")) break;
  }
  const { readFileSync } = await import("node:fs");
  const id = readFileSync(join(home, "label"), "utf8").trim().split("=")[1];
  const rpc = (terminal, request) => JSON.parse(execFileSync(process.execPath,
    [cli, "chat", "rpc", terminal, id, JSON.stringify(request)], { env, timeout: 2000 }));
  assert.match(rpc("t5", { op: "read", since: 0 }).error, /Terminal/);
  assert.equal(rpc("t4", { op: "send", text: "line 1\nline 2" }).accepted, "t");
  const page = rpc("t4", { op: "read", since: 0 });
  assert.equal(page.model, "test");
  assert.equal(page.items[0].text, "line 1\nline 2");
  assert.equal(rpc("t4", { op: "read", since: page.rev }).items.length, 0);
  const exit = once(child, "exit");
  child.kill();
  await exit;
  assert.equal(readFileSync(join(home, "label"), "utf8").trim(), "shepherd.chat-server=");
});


async function startAcp() {
  const writes = [];
  const chat = new AcpChat(msg => writes.push(msg), () => {}, "Test agent");
  const started = chat.start();
  const hello = writes.shift();
  assert.equal(hello.jsonrpc, "2.0");
  assert.equal(hello.params.protocolVersion, 1);
  chat.receive({ id: hello.id, result: { protocolVersion: 1 } });
  await Promise.resolve();
  const session = writes.shift();
  assert.equal(session.method, "session/new");
  assert.equal(session.params.cwd, process.cwd());
  chat.receive({ id: session.id, result: { sessionId: "ours" } });
  await started;
  const { accepted } = await chat.action({ op: "send", text: "hello" });
  const prompt = writes.shift();
  assert.equal(prompt.method, "session/prompt");
  assert.deepEqual(prompt.params, { sessionId: "ours", prompt: [{ type: "text", text: "hello" }] });
  assert.equal(accepted, chat.turn);
  const update = (update, sessionId = "ours") => chat.receive({ method: "session/update", params: { sessionId, update } });
  const permission = (id, options, sessionId = "ours") => chat.receive({
    id, method: "session/request_permission", params: { sessionId, toolCall: { title: "Run pwd", toolCallId: "c" }, options },
  });
  return { chat, writes, prompt, update, permission };
}

test("ACP returns before prompt completion, streams into one reply and merges tool updates", async () => {
  const { chat, prompt, update } = await startAcp();
  await assert.rejects(chat.action({ op: "send", text: "again" }), /still working/);
  const chunk = text => ({ sessionUpdate: "agent_message_chunk", content: { type: "text", text } });
  update(chunk("foreign"), "theirs");
  update(chunk("one"));
  update(chunk(" two"));
  update({ sessionUpdate: "tool_call", toolCallId: "c", title: "List files", kind: "execute" });
  update({ sessionUpdate: "tool_call_update", toolCallId: "c", status: "completed",
    content: [{ type: "content", content: { type: "text", text: "ok" } }] });
  update(chunk("three"));
  const page = await chat.action({ op: "read" });
  assert.deepEqual(page.agent, { name: "Test agent", protocol: "ACP", images: false });
  assert.deepEqual(page.actions, ["stop"]);
  assert.deepEqual(page.items.map(it => it.text ?? it.input.description), ["hello", "one two", "List files", "three"]);
  assert.equal(page.items[2].result.text, "ok");
  chat.receive({ id: prompt.id, result: { stopReason: "end_turn" } });
  await Promise.resolve();
  const next = await chat.action({ op: "read", since: page.rev });
  assert.deepEqual(next.actions, ["send"]);
  assert.equal(next.turn, null);
  assert.deepEqual(next.items, []);
});

test("ACP forwards only offered one-time choices and cancels pending permissions on stop", async () => {
  const { chat, writes, prompt, permission } = await startAcp();
  const turn = chat.turn;
  const once = { name: "Allow this command", kind: "allow_once", optionId: "op-1" };
  const always = { name: "Always", kind: "allow_always", optionId: "op-2" };
  permission(1, [always]);
  permission(2, [once], "theirs");
  assert.deepEqual(writes.splice(0).map(m => m.result.outcome.outcome), ["cancelled", "cancelled"]);
  permission(3, [once, always]);
  const { request } = await chat.action({ op: "read" });
  assert.deepEqual(request.choices.map(c => c.id), [null, "op-1"]);
  await assert.rejects(chat.action({ op: "answer", turn, id: 3, decision: "op-2" }));
  await chat.action({ op: "answer", turn, id: 3, decision: "op-1" });
  assert.deepEqual(writes.shift().result.outcome, { outcome: "selected", optionId: "op-1" });
  permission("a", [once]);
  permission("b", [once]);
  await chat.action({ op: "stop", turn });
  assert.deepEqual(writes.shift(), { jsonrpc: "2.0", method: "session/cancel", params: { sessionId: "ours" } });
  assert.deepEqual(writes.map(m => [m.id, m.result.outcome.outcome]), [["a", "cancelled"], ["b", "cancelled"]]);
  assert.deepEqual((await chat.action({ op: "read" })).actions, []);
  await assert.rejects(chat.action({ op: "stop", turn }));
  chat.receive({ id: prompt.id, result: { stopReason: "cancelled" } });
  await Promise.resolve();
  assert.equal(chat.turn, null);
  assert.equal([...chat.items.values()].at(-1).text, "Turn stopped");
});

test("Codex sends an image without requiring extra text", async () => {
  const writes = [];
  const chat = new CodexChat(msg => writes.push(msg), () => {});
  chat.thread = "a";
  const response = chat.action({ op: "send", text: "", images: ["/tmp/screen shot.png"] });
  assert.deepEqual(writes[0]?.params.input, [{ type: "localImage", path: "/tmp/screen shot.png" }]);
  chat.receive({ id: writes[0].id, result: { turn: { id: "t" } } });
  await response;
});

test("ACP sends inline image data only when the agent supports images", async t => {
  const dir = mkdtempSync(join(tmpdir(), "chat-image-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "image.png");
  const data = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
  writeFileSync(file, Buffer.from(data, "base64"));
  const writes = [];
  const chat = new AcpChat(msg => writes.push(msg), () => {}, "Viewer");
  const ready = chat.start();
  chat.receive({ id: writes.shift().id, result: { protocolVersion: 1, agentCapabilities: { promptCapabilities: { image: true } } } });
  await Promise.resolve();
  chat.receive({ id: writes.shift().id, result: { sessionId: "img" } });
  await ready;
  await chat.action({ op: "send", text: "look", images: [file] });
  assert.deepEqual(writes.shift().params.prompt, [{ type: "image", mimeType: "image/png", data }, { type: "text", text: "look" }]);
  const { chat: textOnly } = await startAcp();
  await assert.rejects(textOnly.action({ op: "send", images: [file] }), /only accepts text/);
});
