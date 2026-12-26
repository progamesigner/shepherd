import { ChatSession, clip } from "./chat-session.mjs";

export class CodexChat extends ChatSession {
  constructor(write, status) {
    super(write, status, { name: "Codex", protocol: "App Server", images: true });
  }

  async start() {
    await this.call("initialize", { clientInfo: { name: "shepherd", version: "1.0.0" } });
    this.write({ method: "initialized" });
    const { thread, model } = await this.call("thread/start", { cwd: process.cwd() });
    this.thread = thread.id;
    this.model = model;
    this.update();
  }

  async send(text, images) {
    const input = images.map(path => ({ type: "localImage", path }));
    if (text) input.push({ type: "text", text });
    const result = await this.call("turn/start", { threadId: this.thread, input });
    if (!this.turn && this.completed !== result.turn.id) this.turn = result.turn.id;
    return { accepted: result.turn.id };
  }

  stop(turnId) {
    return this.call("turn/interrupt", { threadId: this.thread, turnId });
  }

  permission(method, p) {
    if (method !== "item/commandExecution/requestApproval" || p?.threadId !== this.thread ||
        p.turnId !== this.turn || !p.command || p.additionalPermissions || p.networkApprovalContext) return;
    const choices = [{ id: "decline", label: "Decline" }, { id: "accept", label: "Allow once" }]
      .filter(c => !p.availableDecisions || p.availableDecisions.includes(c.id));
    if (choices.length) return { detail: p.command, cwd: p.cwd, reason: p.reason, choices };
  }

  answer(id, decision) {
    this.write({ id, result: { decision } });
  }

  event(method, p) {
    if (!this.thread || p?.threadId !== this.thread) return;
    if (method === "turn/started") {
      this.turn = p.turn.id;
      this.update();
    } else if (method === "turn/completed" && p.turn.id === this.turn) {
      this.completed = p.turn.id;
      this.finish(p.turn.status === "failed" ? p.turn.error?.message ?? "Turn failed"
        : p.turn.status === "interrupted" ? "Turn stopped" : null);
    } else if (method === "serverRequest/resolved") {
      this.requests.delete(p.requestId);
      this.update();
    } else if (p.turnId && p.turnId !== this.turn) return;
    else if (method === "item/agentMessage/delta") {
      const text = (this.items.get(p.itemId)?.text ?? "") + p.delta;
      this.put({ k: "assistant", id: p.itemId, text: clip(text) });
    } else if (method === "item/started" || method === "item/completed") {
      const it = p.item;
      const done = method === "item/completed";
      if (it.type === "userMessage") {
        const text = it.content.map(c => c.text ?? c.path ?? "[attachment]").join("\n");
        this.put({ k: "user", id: it.id, turn: p.turnId ?? this.turn, text: clip(text, 8000) });
      } else if (it.type === "agentMessage" && it.text) {
        this.put({ k: "assistant", id: it.id, text: clip(it.text) });
      } else if (["commandExecution", "fileChange", "mcpToolCall", "webSearch"].includes(it.type)) {
        const name = { commandExecution: "Bash", fileChange: "Patch", mcpToolCall: it.tool, webSearch: "WebSearch" }[it.type];
        const input = it.command ? { command: clip(it.command, 6000) }
          : it.changes ? { file_path: it.changes[0]?.path, diff: clip(it.changes.map(c => c.diff).join("\n"), 8000) }
          : it.query ? { query: it.query } : { server: it.server };
        const err = ["failed", "declined"].includes(it.status) || Boolean(it.exitCode);
        this.put({ k: "tool", id: it.id, name, input, result: done ? { err, text: clip(it.aggregatedOutput ?? it.error?.message, 4000) } : null });
      }
    }
  }
}
