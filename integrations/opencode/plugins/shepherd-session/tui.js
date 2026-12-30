// Shepherd's OpenCode TUI plugin: sends session and activity changes through one hook.
import { spawn } from "node:child_process";

const EVERY = 2000;

function send(session, events) {
  try {
    const child = spawn("shepherd", ["hook", "opencode", "session.updated"], { stdio: ["pipe", "ignore", "ignore"], detached: true });
    child.on("error", () => {});
    child.stdin.on("error", () => {});
    child.stdin.end(JSON.stringify({ session, events }));
    child.unref();
  } catch {}
}

async function setup(api) {
  if (!process.env.HC_TERMINAL_ID) return;
  const models = new Map();
  let reported, loading, started, lastActivity;

  function activity(id, messages) {
    const last = messages.at(-1);
    const parts = Array.isArray(last?.parts) ? last.parts : [];
    const runningTool = parts.findLast(p => p?.type === "tool" && (p.state?.status === "running" || p.state?.status === "pending"));
    let status;
    try { status = api.data.session.status?.(id); } catch {}
    const sig = runningTool
      ? `tool:${runningTool.callID || runningTool.id || ""}:${runningTool.tool || ""}`
      : status?.type === "busy" ? `busy:${last?.id || ""}`
      : status?.type === "error" ? `error:${status.message || ""}`
      : "idle";
    if (started === id && sig === lastActivity) return [];
    lastActivity = sig;

    const events = [];
    if (started !== id) {
      started = id;
      events.push({ type: "session.started", source: "opencode", agent: "opencode" });
    }
    if (runningTool) {
      events.push({
        type: "tool.started",
        source: "opencode",
        id: runningTool.callID || runningTool.id || null,
        name: runningTool.tool || "tool",
        input: runningTool.state?.input ?? {},
      });
    } else if (status?.type === "busy") {
      events.push({ type: "turn.started", source: "opencode" });
    } else if (status?.type === "error") {
      events.push({ type: "turn.completed", source: "opencode", reason: "error", summary: status.message || null });
    } else {
      events.push({ type: "turn.completed", source: "opencode", reason: "done" });
    }
    return events;
  }

  async function load() {
    try {
      const got = await api.client.model.list({ location: api.location });
      for (const m of got?.data ?? []) models.set(`${m.providerID}/${m.id}`, { name: m.name, context: m.limit?.context });
    } catch {}
  }

  function shown() {
    const route = api.ui.router.current();
    if (route?.type !== "session" || !route.sessionID) return null;
    try { return api.data.session.root(route.sessionID) || route.sessionID; } catch { return route.sessionID; }
  }

  function sessionInfo(messages) {
    const step = messages.findLast(m => m?.type === "assistant" && m.tokens);
    if (!step?.model?.id) return null;
    const key = `${step.model.providerID}/${step.model.id}`;
    const info = models.get(key);
    if (!info && !loading) loading = load().finally(() => { loading = null; });
    const t = step.tokens, n = v => (typeof v === "number" && v > 0 ? v : 0);
    const used = n(t.input) + n(t.output) + n(t.reasoning) + n(t.cache?.read) + n(t.cache?.write);
    const given = n(t.input) + n(t.cache?.read) + n(t.cache?.write);
    const size = info?.context || null;
    const variant = step.model.variant && step.model.variant !== "default" ? step.model.variant : null;
    return {
      model: info?.name ?? step.model.id, model_id: step.model.id, effort: variant,
      thinking: n(t.reasoning) > 0, tokens: used || null, size,
      ctx_at: step.time?.completed ?? null,
      cache: given ? Math.floor(100 * n(t.cache?.read) / given) : null,
    };
  }

  function tick() {
    const id = shown();
    if (!id) {
      if (started) send(null, [{ type: "session.ended" }]);
      started = reported = null;
      return;
    }
    const messages = api.data.session.message.list(id) ?? [];
    const events = activity(id, messages);
    const session = sessionInfo(messages);
    const line = JSON.stringify(session);
    if (!events.length && line === reported) return;
    reported = line;
    send(session, events);
  }

  await load();
  const timer = setInterval(tick, EVERY);
  tick();
  return () => clearInterval(timer);
}

export default { id: "shepherd-session", setup };
