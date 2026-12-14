// Shepherd's OpenCode reporter: the shown session's model and context, for Herdr App.
//
// OpenCode runs its server half in one shared background service, which can't tell
// terminals apart, so this is a TUI part: it runs in each TUI, with that terminal's
// HC_TERMINAL_ID. Every two seconds it reads the shown session's last assistant step
// and, when anything changed, hands it to `shepherd report` in the shape Claude Code's
// status line uses. OpenCode's quota stays with the shepherd-quota mod.
import { spawn } from "node:child_process"

const EVERY = 2000

async function setup(api) {
  if (!process.env.HC_TERMINAL_ID) return
  const models = new Map() // "provider/model" -> { name, context }
  let reported, loading

  async function load() {
    try {
      const got = await api.client.model.list({ location: api.location })
      for (const m of got?.data ?? []) models.set(`${m.providerID}/${m.id}`, { name: m.name, context: m.limit?.context })
    } catch {}
  }

  function shown() {
    const route = api.ui.router.current()
    if (route?.type !== "session" || !route.sessionID) return null
    // Subagent views belong to the root conversation.
    try { return api.data.session.root(route.sessionID) || route.sessionID } catch { return route.sessionID }
  }

  function tick() {
    const id = shown()
    if (!id) return
    const step = [...(api.data.session.message.list(id) ?? [])].reverse().find((m) => m?.type === "assistant" && m.tokens)
    if (!step?.model?.id) return
    const key = `${step.model.providerID}/${step.model.id}`
    const info = models.get(key)
    if (!info && !loading) loading = load().finally(() => { loading = null })
    const t = step.tokens, n = (v) => (typeof v === "number" && v > 0 ? v : 0)
    // What the window holds after the step, cache included, as OpenCode counts it.
    const used = n(t.input) + n(t.output) + n(t.reasoning) + n(t.cache?.read) + n(t.cache?.write)
    const given = n(t.input) + n(t.cache?.read) + n(t.cache?.write)
    const size = info?.context || null
    const variant = step.model.variant && step.model.variant !== "default" ? step.model.variant : null
    const line = JSON.stringify({
      model: { display_name: info?.name ?? step.model.id, id: step.model.id },
      effort: { level: variant },
      context_window: {
        used_percentage: size && used ? Math.min(100, (used * 100) / size) : null,
        total_input_tokens: used || null,
        context_window_size: size,
      },
      prompt_cache: { hit_ratio: given ? n(t.cache?.read) / given : null },
    })
    if (line === reported) return
    reported = line
    try {
      const child = spawn("shepherd", ["report"], { stdio: ["pipe", "ignore", "ignore"], detached: true })
      child.on("error", () => {})
      child.stdin.end(line)
      child.unref()
    } catch {}
  }

  await load()
  const timer = setInterval(tick, EVERY)
  tick()
  return () => clearInterval(timer)
}

export default { id: "shepherd-session", setup }
