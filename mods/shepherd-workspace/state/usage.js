// Quota aggregation and on-demand provider polling via `shepherd usage <provider>`.

import { agents, terminals, panes, exec, shared, setShared } from "herdr";
import { SHARED } from "../../../core/protocol.js";
import { PROVIDERS, ORDER, providerOf, accountKey, PARSE, planName } from "../../../core/providers.js";
import { machineOf } from "../../../core/platform.js";

const POLL_MS = 5 * 60000;
const CHECK_MS = 60000;
const MAX_RETRY_MS = 30 * 60000;

export function* running(terms, active, ps) {
  const byAddress = new Map(), extra = new Map();
  for (const a of active) if (a.address) byAddress.set(a.address, a);
  yield* byAddress.values();
  for (const t of terms) if (!byAddress.has(t.address)) extra.set(t.address, t);
  for (const p of ps) if (p.terminal && !byAddress.has(p.terminal)) {
    byAddress.set(p.terminal, true);
    yield { ...extra.get(p.terminal), address: p.terminal, program: p.program };
  }
  for (const [id, t] of extra) if (id && !byAddress.has(id)) yield t;
}

let last;

export function entries(now) {
  const store = shared(SHARED.quotaStore), saved = JSON.stringify(store);
  if (last && now >= last.at && now < last.reset && saved === last.saved) return last.list;
  let reset = Infinity;
  const byKey = new Map();
  for (const e of Object.values(store ?? {})) {
    const old = byKey.get(e.key);
    const machines = old?.machines ?? [];
    for (const m of e.machines) if (!machines.includes(m)) machines.push(m);
    if (!old || e.at > old.at) byKey.set(e.key, { ...e, machines });
  }
  for (const e of byKey.values()) {
    e.plan = planName(e.provider, e.plan, e.account);
    e.windows = e.windows.map(w => {
      if (!w.resets) return w;
      if (w.resets <= now) return { ...w, used: null, resets: null, rolled: true };
      reset = Math.min(reset, w.resets);
      return w;
    });
  }
  const rank = p => (ORDER.includes(p) ? ORDER.indexOf(p) : ORDER.length);
  const list = [...byKey.values()].sort((a, b) => (a.provider === b.provider ? b.at - a.at : rank(a.provider) - rank(b.provider)));
  last = { list, at: now, reset, saved };
  return list;
}

export const who = e => e.account?.email || e.account?.name || e.account?.org || (e.machines?.[0] ? e.machines[0] : "this computer");
export const left = w => (typeof w?.used === "number" ? Math.max(0, Math.min(100, 100 - w.used)) : null);

export function elapsed(w, span, now) {
  if (!w?.resets || !span) return null;
  return Math.max(0, Math.min(1, 1 - (w.resets - now) / span));
}

export function paceDelta(w, now) {
  const e = elapsed(w, w?.span, now);
  return e === null || typeof w?.used !== "number" ? null : w.used - e * 100;
}

export function urgency(e, now) {
  let best = null;
  for (const w of e.windows) {
    const l = left(w);
    if (l === null) continue;
    const score = l - Math.max(0, paceDelta(w, now) ?? 0) / 2;
    if (!best || score < best.score) best = { w, score, left: l };
  }
  return best;
}

const READINGS = new Map();
function runsOut(key, w, at, now) {
  const l = left(w), k = key + "|" + w.label;
  if (l === null || !at) return null;
  const same = r => Math.abs((r.resets ?? 0) - (w.resets ?? 0)) < 5 * 60000 && r.left >= l;
  const list = (READINGS.get(k) ?? []).filter(r => now - r.at < 2 * 3600000 && same(r));
  if (list.at(-1)?.at !== at) list.push({ at, left: l, resets: w.resets });
  READINGS.set(k, list);
  const used = list[0].left - l, span = at - list[0].at;
  if (used < 2 || span < 10 * 60000) return null;
  const end = Math.round(at + (l / used) * span);
  return !w.resets || end < w.resets ? end : null;
}

function publish() {
  const terms = terminals(), now = Date.now(), list = entries(now);
  const users = new Map(list.map(e => [e.key, []]));
  for (const a of running(terms, agents(), panes())) {
    const p = providerOf(a);
    const key = p && list.find(e => e.provider === p && e.machines.includes(machineOf(a.address)))?.key;
    users.get(key)?.push(a.address);
  }
  const out = list.map(e => ({
    key: e.key, provider: e.provider, name: PROVIDERS[e.provider]?.name ?? e.provider, plan: e.plan, who: who(e), at: e.at,
    score: urgency(e, now)?.score ?? 101, users: users.get(e.key),
    windows: e.windows.map(w => ({ label: w.label, left: left(w), resets: w.resets, span: w.span, out: runsOut(e.key, w, e.at, now) })),
  })).sort((a, b) => a.score - b.score);
  if (JSON.stringify(out) !== JSON.stringify(shared(SHARED.accounts))) setShared(SHARED.accounts, out);
}

export class Usage {
  constructor(cx) {
    this.asked = shared(SHARED.quotaRefresh);
    this.polled = new Map();
    this.busy = new Set();
    this.errors = new Map();
    publish();
    cx.timer.every(CHECK_MS, cx => {
      this.poll(cx);
      publish();
      cx.notify();
    });
  }

  update(cx, focus) {
    const asked = shared(SHARED.quotaRefresh);
    const manual = typeof asked === "number" && asked !== this.asked;
    const missing = focus?.provider ? `${focus.machine}|${focus.provider}` : null;
    if (!manual && this.missing === missing) return;
    this.asked = asked;
    this.missing = missing;
    this.poll(cx, manual);
  }

  poll(cx, manual = false) {
    const now = Date.now();
    const wanted = new Set();
    for (const a of running(terminals(), agents(), panes())) {
      const provider = providerOf(a);
      if (provider) wanted.add(`${machineOf(a.address)}|${provider}`);
    }
    if (manual) {
      for (const e of Object.values(shared(SHARED.quotaStore) ?? {})) {
        if (!Object.hasOwn(PROVIDERS, e.provider)) continue;
        for (const machine of e.machines ?? []) wanted.add(`${machine}|${e.provider}`);
      }
      this.refresh = { pending: new Set(wanted), updated: 0, failures: [] };
      this.progress();
    }
    for (const job of wanted) {
      const previous = this.polled.get(job);
      if ((!manual && previous?.next > now) || this.busy.has(job)) continue;
      this.busy.add(job);
      const [m, provider] = job.split("|");
      cx.spawn(async cx => {
        let ok = false, reset = Infinity;
        try {
          const r = await exec("shepherd", ["usage", provider], { on: m || null });
          const out = JSON.parse(r.stdout || "{}");
          if (out.error || !out.usage) throw Error(out.error || r.stderr || "no answer");
          const windows = PARSE[provider](out.usage);
          if (!windows.some(w => typeof w.used === "number")) throw Error("no quota windows in the answer");
          const account = provider === "codex" ? { ...out.account, email: out.usage.email ?? null }
            : provider === "copilot" ? { id: out.usage.login ?? null, name: out.usage.login ?? null }
            : out.account ?? {};
          const plan = provider === "copilot" ? out.usage.copilot_plan
            : out.usage.plan_type ?? out.usage.plan?.name ?? out.usage.plan ?? account.tier;
          const e = {
            key: accountKey(provider, account, m),
            provider,
            account,
            plan: typeof plan === "string" ? plan : null,
            windows,
            at: Date.now(),
            source: "usage endpoint",
            machines: [m],
          };
          setShared(SHARED.quotaStore, { ...(shared(SHARED.quotaStore) ?? {}), [job]: e });
          for (const w of windows) if (w.resets > e.at) reset = Math.min(reset, w.resets);
          this.errors.delete(job);
          ok = true;
        } catch (error) {
          this.errors.set(job, `${PROVIDERS[provider].name}${m ? ` on ${m}` : ""}: ${String(error.message ?? error).split("\n")[0].slice(0, 160)}`);
        } finally {
          const failures = ok ? 0 : (previous?.failures ?? 0) + 1;
          const next = ok ? Math.min(reset, Date.now() + POLL_MS)
            : now + Math.min(MAX_RETRY_MS, CHECK_MS * 2 ** (failures - 1));
          this.polled.set(job, { next, failures });
          this.busy.delete(job);
          if (this.refresh?.pending.delete(job)) {
            if (ok) this.refresh.updated++;
            else this.refresh.failures.push(this.errors.get(job));
            this.progress();
          }
          if (ok) publish();
          cx.notify();
        }
      });
    }
  }

  progress() {
    const { pending, updated, failures } = this.refresh;
    const done = updated + failures.length;
    const message = pending.size ? `Refreshing ${done} of ${done + pending.size}…`
      : [updated && `${updated} updated`, failures.length && `${failures.length} failed`].filter(Boolean).join(" · ") || "No active providers";
    setShared(SHARED.quotaStatus, { at: Date.now(), busy: pending.size > 0, message, failures: [...failures] });
    if (!pending.size) this.refresh = null;
  }
}

export { PROVIDERS, ORDER, providerOf, machineOf };
