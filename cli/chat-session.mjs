export const clip = (text, n = 20000) => text?.length > n ? text.slice(0, n) + "…" : text ?? "";

export class ChatSession {
  constructor(write, status, agent) {
    this.write = write;
    this.agent = agent;
    this.status = status;
    this.calls = new Map();
    this.items = new Map();
    this.requests = new Map();
    this.seq = this.rev = 0;
    this.turn = null;
  }

  call(method, params) {
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      this.calls.set(id, { resolve, reject });
      this.write({ id, method, params });
    });
  }

  update() {
    this.rev++;
    const state = this.requests.size ? "blocked" : this.turn ? "working" : "idle";
    if (this.state !== state) this.status(state);
    this.state = state;
  }

  put(item) {
    this.items.set(item.id, { ...item, rev: this.rev + 1 });
    if (this.items.size > 600) this.items.delete(this.items.keys().next().value);
    this.update();
  }

  note(text) {
    this.put({ k: "note", id: "note-" + this.rev, text: clip(text, 600) });
  }

  receive({ id, method, params: p, result, error }) {
    if (!method) {
      const call = this.calls.get(id);
      this.calls.delete(id);
      if (error) call?.reject(Error(error.message));
      else call?.resolve(result);
      return;
    }
    if (id != null) {
      const request = this.permission(method, p);
      if (request && this.turn) {
        this.requests.set(id, { id, ...request });
        this.update();
      } else {
        this.unsupported(id, method);
      }
      return;
    }
    this.event(method, p);
  }

  unsupported(id, method) {
    this.write({ id, error: { code: -32601, message: "Unsupported request in Shepherd Chat" } });
    this.note(`${this.agent.name} requested ${method}. Chat cannot handle this request.`);
  }

  finish(note) {
    this.stopping = false;
    this.turn = null;
    this.requests.clear();
    if (note) this.note(note);
    else this.update();
  }

  async action({ op, since = 0, text = "", images = [], turn, id, decision }) {
    if (op === "read") {
      const items = [...this.items.values()].filter(it => it.rev > since);
      const actions = [];
      if (!this.turn && !this.starting) actions.push("send");
      if (this.turn && !this.stopping && this.stop) actions.push("stop");
      const request = this.requests.values().next().value;
      return { items, rev: this.rev, model: this.model, turn: this.turn, request, agent: this.agent, actions };
    }
    if (op === "send" && (text.trim() || images.length)) {
      if (images.length && !this.agent.images) throw Error("This agent only accepts text.");
      if (this.turn || this.starting) throw Error(`${this.agent.name} is still working.`);
      this.starting = true;
      this.update();
      try { return await this.send(text, images); }
      finally { this.starting = false; this.update(); }
    }
    if (!turn || turn !== this.turn) throw Error("The turn changed. Check the conversation.");
    if (op === "stop" && this.stop && !this.stopping) {
      this.stopping = true;
      this.update();
      try { return await this.stop(turn); }
      catch (error) { this.stopping = false; this.update(); throw error; }
    }
    const request = this.requests.get(id);
    if (op === "answer" && request?.choices.some(c => c.id === decision)) {
      this.answer(id, decision);
      this.requests.delete(id);
      this.update();
      return;
    }
    throw Error("The request is no longer available.");
  }
}
