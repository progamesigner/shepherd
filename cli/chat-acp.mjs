import { readFile } from "node:fs/promises";
import { extname } from "node:path";
import { ChatSession, clip } from "./chat-session.mjs";

export class AcpChat extends ChatSession {
  constructor(write, status, name) {
    super(msg => write({ jsonrpc: "2.0", ...msg }), status, { name, protocol: "ACP" });
  }

  async start() {
    const hello = await this.call("initialize", {
      protocolVersion: 1, clientCapabilities: {}, clientInfo: { name: "shepherd", version: "1.0.0" },
    });
    if (hello.protocolVersion !== 1) throw Error("Chat requires ACP v1");
    const session = await this.call("session/new", { cwd: process.cwd(), mcpServers: [] });
    if (!session.sessionId) throw Error("The agent returned no session ID");
    this.agent.images = hello.agentCapabilities?.promptCapabilities?.image === true;
    this.sessionId = session.sessionId;
    this.model = session.models?.currentModelId;
    this.update();
  }

  async send(text, images) {
    const prompt = [];
    for (const path of images) {
      const ext = extname(path).slice(1).toLowerCase().replace("jpg", "jpeg");
      if (!["png", "jpeg", "gif", "webp"].includes(ext)) throw Error("Unsupported image format");
      prompt.push({ type: "image", mimeType: "image/" + ext, data: await readFile(path, "base64") });
    }
    if (text) prompt.push({ type: "text", text });
    const turn = this.turn = `prompt-${this.seq + 1}`;
    this.reply = null;
    this.put({ k: "user", id: turn, turn, text: clip(text || "[Image]", 8000) });
    // ACP answers session/prompt only after the entire turn has finished.
    this.call("session/prompt", { sessionId: this.sessionId, prompt }).then(
      ({ stopReason }) => {
        const reason = stopReason === "cancelled" ? "Turn stopped"
          : stopReason === "end_turn" ? null : `Turn ended (${stopReason})`;
        this.finish(reason);
      },
      error => this.finish(error.message),
    );
    return { accepted: turn };
  }

  stop() {
    this.write({ method: "session/cancel", params: { sessionId: this.sessionId } });
    for (const id of this.requests.keys()) this.answer(id, null);
    this.requests.clear();
    for (const it of this.items.values()) {
      if (it.k === "tool" && it.turn === this.turn && !it.result) {
        this.put({ ...it, result: { err: true, text: "Cancelled" } });
      }
    }
    this.update();
  }

  permission(method, p) {
    if (method !== "session/request_permission" || this.stopping || p?.sessionId !== this.sessionId) return;
    const tool = p.toolCall;
    const previous = this.items.get(`${this.turn}:tool:${tool.toolCallId}`);
    const reason = tool.title || previous?.input.description;
    const detail = tool.rawInput != null ? JSON.stringify(tool.rawInput, null, 2) : previous?.input.details;
    const choices = p.options.filter(o => o.kind === "allow_once" || o.kind === "reject_once")
      .map(o => ({ id: o.optionId, label: o.name }));
    if ((!reason && !detail) || !choices.length) return;
    if (!p.options.some(o => o.kind === "reject_once")) choices.unshift({ id: null, label: "Cancel" });
    return { reason, detail, choices };
  }

  unsupported(id, method) {
    if (method === "session/request_permission") {
      this.answer(id, null);
      if (!this.stopping) this.note("Cancelled a permission request without a usable one-time choice.");
    } else super.unsupported(id, method);
  }

  answer(id, optionId) {
    const outcome = optionId === null ? { outcome: "cancelled" } : { outcome: "selected", optionId };
    this.write({ id, result: { outcome } });
  }

  event(method, p) {
    if (method !== "session/update" || p?.sessionId !== this.sessionId || !this.turn) return;
    const u = p.update;
    if (u.sessionUpdate === "agent_message_chunk" && u.content.type === "text") {
      this.reply ??= `${this.turn}:message:${this.rev}`;
      const text = (this.items.get(this.reply)?.text ?? "") + u.content.text;
      this.put({ k: "assistant", id: this.reply, text: clip(text) });
    } else if (u.sessionUpdate === "tool_call" || u.sessionUpdate === "tool_call_update") {
      const id = `${this.turn}:tool:${u.toolCallId}`;
      const old = this.items.get(id);
      if (!old) this.reply = null;
      const input = { ...old?.input, description: u.title ?? old?.input.description ?? "Tool call" };
      if (u.rawInput != null) input.details = clip(JSON.stringify(u.rawInput), 6000);
      const text = u.content?.map(c => c.content?.text).filter(Boolean).join("\n");
      const output = clip(text ?? old?.output, 4000);
      const done = ["completed", "failed", "cancelled"].includes(u.status);
      const result = done ? { err: u.status !== "completed", text: output } : old?.result;
      this.put({ k: "tool", id, turn: this.turn, name: u.kind ?? old?.name ?? "Tool", input, output, result });
    }
  }
}
