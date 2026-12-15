import { agents, terminals, panes, exec, shared, setShared, window } from "herdr";
import { keys, quota } from "./data.js";
import { PARSE, bucketWindows, planName, mainWindows, toMs, win, windowsOf } from "./parse.js";

const FRESH_MS = 10 * 60000; // a label newer than this needs no fallback
const POLL_MS = 5 * 60000; // fallback at most this often per machine and provider
const RETRY_MS = 30 * 60000; // after a failed fallback (no login, no curl/jq)

// Prints {"account": {...}, "usage": <endpoint body>} or {"error": "..."}. Needs curl and jq.
// The token goes to curl on stdin (-H @-), so it is not in the process list.
const FALLBACK = `
fail() { jq -nc --arg e "$1" '{error: $e}' 2>/dev/null || printf '{"error":"fallback needs jq"}\\n'; exit 0; }
command -v curl >/dev/null 2>&1 || fail "curl is not installed"
command -v jq >/dev/null 2>&1 || fail "jq is not installed"
case "$1" in
claude)
  dir=\${CLAUDE_CONFIG_DIR:-$HOME/.claude}
  conf=\${CLAUDE_CONFIG_DIR:+$CLAUDE_CONFIG_DIR/.claude.json}; conf=\${conf:-$HOME/.claude.json}
  token=$(jq -r '.claudeAiOauth.accessToken // empty' "$dir/.credentials.json" 2>/dev/null)
  if [ -z "$token" ] && command -v security >/dev/null 2>&1; then
    token=$(security find-generic-password -s 'Claude Code-credentials' -w 2>/dev/null | jq -r '.claudeAiOauth.accessToken // empty' 2>/dev/null)
  fi
  [ -n "$token" ] || fail "no Claude Code login"
  account=$(jq -c '.oauthAccount // {} | {id: .accountUuid, email: .emailAddress, org: .organizationName,
        organizationType: .organizationType, seatTier: .seatTier, tier: .organizationRateLimitTier}' "$conf" 2>/dev/null) || account='{}'
  body=$(printf 'Authorization: Bearer %s\\n' "$token" | curl -fsS -m 15 -H @- -H 'anthropic-beta: oauth-2025-04-20' -H 'Accept: application/json' https://api.anthropic.com/api/oauth/usage 2>&1) || fail "$body"
  ;;
codex)
  auth=\${CODEX_HOME:-$HOME/.codex}/auth.json
  token=$(jq -r '.tokens.access_token // empty' "$auth" 2>/dev/null)
  id=$(jq -r '.tokens.account_id // empty' "$auth" 2>/dev/null)
  [ -n "$token" ] || fail "no Codex login"
  account=$(jq -nc --arg id "$id" '{id: (if $id == "" then null else $id end)}')
  body=$({ printf 'Authorization: Bearer %s\\n' "$token"; [ -n "$id" ] && printf 'ChatGPT-Account-Id: %s\\n' "$id"; } | curl -fsS -m 15 -H @- -H 'User-Agent: codex_cli_rs/0.1' -H 'Accept: application/json' https://chatgpt.com/backend-api/wham/usage 2>&1) || fail "$body"
  ;;
copilot)
  # Copilot CLI's login (its config starts with // comments), else OpenCode's Copilot
  # login, else gh's token.
  token=$(sed '/^[[:space:]]*\\/\\//d' "\${COPILOT_HOME:-$HOME/.copilot}/config.json" 2>/dev/null | jq -r '[.authTokens // {} | to_entries[] | .value.token // empty][0] // empty' 2>/dev/null)
  [ -n "$token" ] || token=$(jq -r '."github-copilot".refresh // empty' "\${XDG_DATA_HOME:-$HOME/.local/share}/opencode/auth.json" 2>/dev/null)
  [ -n "$token" ] || token=$(gh auth token 2>/dev/null)
  [ -n "$token" ] || fail "no Copilot login"
  account='{}'
  body=$(printf 'Authorization: token %s\\n' "$token" | curl -fsS -m 15 -H @- -H 'Accept: application/json' -H 'X-GitHub-Api-Version: 2025-04-01' https://api.github.com/copilot_internal/user 2>&1) || fail "$body"
  body=$(printf '%s' "$body" | jq -c '{login, copilot_plan, quota_reset_date, quota_reset_date_utc, quota_snapshots}' 2>/dev/null) || fail "unexpected answer"
  ;;
opencode)
  # OpenCode's Console sign-in (opencode auth login), as OpenCode itself reads Go usage.
  db=\${XDG_DATA_HOME:-$HOME/.local/share}/opencode/opencode.db
  [ -f "$db" ] || fail "no OpenCode data"
  q="select value from credential where integration_id = 'opencode' and active = 1 order by time_updated desc limit 1"
  cred=$(sqlite3 -readonly "$db" "$q" 2>/dev/null)
  if [ -z "$cred" ] && command -v python3 >/dev/null 2>&1; then
    cred=$(python3 -I -c 'import sqlite3, sys; r = sqlite3.connect("file:" + sys.argv[1] + "?mode=ro", uri=True).execute(sys.argv[2]).fetchone(); print(r[0] if r else "")' "$db" "$q" 2>/dev/null)
  fi
  [ -n "$cred" ] || fail "no OpenCode Console login (needs sqlite3 or python3 to read it)"
  token=$(printf '%s' "$cred" | jq -r 'if .type == "oauth" then .access else .key end // empty' 2>/dev/null)
  org=$(printf '%s' "$cred" | jq -r '.metadata.orgID // empty' 2>/dev/null)
  expires=$(printf '%s' "$cred" | jq -r '.expires // 0 | floor' 2>/dev/null)
  [ -n "$token" ] && [ -n "$org" ] || fail "no OpenCode Console workspace"
  [ "\${expires:-0}" = 0 ] || [ "$expires" -gt "$(date +%s)000" ] || fail "OpenCode Console login expired; open OpenCode to refresh it"
  origin=$(printf '%s' "$cred" | jq -r '.metadata.server // "https://opencode.ai"' | sed -E 's#^(https?://[^/]+).*#\\1#; s#//console\\.opencode\\.ai$#//opencode.ai#')
  account=$(printf '%s' "$cred" | jq -c '.metadata // {} | {id: (.accountID // null), email: (.email // null), org: (.orgName // null)}')
  body=$({ printf 'Authorization: Bearer %s\\n' "$token"; printf 'x-opencode-org-id: %s\\n' "$org"; } | curl -fsS -m 15 -H @- -H 'Accept: application/json' "$origin/zen/go/v1/usage" 2>&1) || fail "$body"
  ;;
*) fail "unknown provider" ;;
esac
printf '%s' "$body" | jq -c --argjson account "$account" '{account: $account, usage: .}' 2>/dev/null || fail "unexpected answer"
`;

// Whether an agent runs this program, by Herdr's agent kind, program key or name.
// Whether a running program is this one: by Herdr's agent kind, the program table's key or
// name, or the terminal's foreground process (herdr-core does not know every agent: OpenCode
// and Copilot CLI run as plain terminals, Copilot's process even calls itself "MainThread").
const baseName = (v) => (typeof v === "string" ? v.split(/[\\/]/).at(-1) : null);
const runs = (re) => (a) => [
  a.app, a.agent, a.program?.key, a.program?.name,
  a.foreground?.name, baseName(a.foreground?.argv?.[0]), baseName(a.argv?.at?.(-1)),
].some((v) => typeof v === "string" && re.test(v));

// Every program that might hold a login: Herdr's agents, then every terminal pane (with
// its pane's program and its terminal's own fields), one per address.
function* running(terms, active, ps) {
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

const providerOf = (a) => (a ? ORDER.find((p) => PROVIDERS[p].is(a)) : undefined);

// In display order. `fallback`: asked on the login's machine when no label is fresh.
const PROVIDERS = {
  claude: { name: "Claude", app: "Claude Code", fallback: true, is: runs(/^claude([- ]code)?$/i) },
  codex: { name: "Codex", app: "Codex", fallback: true, is: runs(/^codex$/i) },
  copilot: { name: "Copilot", app: "GitHub Copilot", fallback: true, is: runs(/copilot/i) },
  opencode: { name: "OpenCode", app: "OpenCode", fallback: true, is: runs(/^open ?code$/i) },
  // Only shepherd report brings its quota: from its language server while agy runs,
  // else from its status line.
  antigravity: { name: "Antigravity", app: "Antigravity CLI", fallback: false, is: runs(/antigravity|^agy$/i) },
};
const ORDER = Object.keys(PROVIDERS);

const machineOf = (address) => (address?.includes("/") ? address.slice(0, address.indexOf("/")) : "");

const accountKey = (provider, account, machine) => `${provider}:${account?.id || account?.email || `@${machine}`}`;

// One account's numbers from a `shepherd.quota` label.
function fromLabel(terminal) {
  const q = quota(terminal);
  if (!q || !Object.hasOwn(PROVIDERS, q.provider)) return null;
  const machine = machineOf(terminal.address);
  return {
    key: accountKey(q.provider, q.account, machine),
    provider: q.provider,
    account: q.account ?? {},
    plan: q.plan ?? null,
    windows: Array.isArray(q.windows) ? bucketWindows(q.windows)
      : mainWindows(win(q.five_hour?.used, q.five_hour?.resets), win(q.seven_day?.used, q.seven_day?.resets)),
    at: toMs(q.at) ?? 0,
    source: q.source ?? "status line",
    machines: [machine],
  };
}

// Only keep decoded labels for the current terminal list. A reset needs no new label.
const reports = [];
let last;
export function reportFor(terminal, index) {
  const raw = terminal.labels?.[keys.quota], address = terminal.address, prev = reports[index];
  return prev && prev.address === address && prev.raw === raw ? prev : { address, raw, entry: fromLabel(terminal) };
}

function entries(now, terms = terminals()) {
  const store = shared(keys.quota), saved = JSON.stringify(store);
  let changed = reports.length !== terms.length;
  reports.length = terms.length;
  terms.forEach((t, i) => {
    const report = reportFor(t, i);
    if (reports[i] !== report) changed = true;
    reports[i] = report;
  });
  if (!changed && last && now >= last.at && now < last.reset && saved === last.saved) return last.list;

  let reset = Infinity;
  const byKey = new Map();
  const add = e => {
    if (!e) return;
    const old = byKey.get(e.key);
    if (!old) {
      byKey.set(e.key, { ...e, machines: [...(e.machines ?? [])] });
      return;
    }
    const machines = old.machines;
    for (const m of e.machines ?? []) if (!machines.includes(m)) machines.push(m);
    const latest = old.at >= e.at ? old : e, prior = latest === old ? e : old;
    const org = latest.account?.org;
    if (org && prior.account?.org && org !== prior.account.org) {
      if (latest !== old) byKey.set(e.key, { ...latest, machines });
      return;
    }
    const account = { ...prior.account, ...latest.account }, plan = latest.plan ?? prior.plan;
    if (latest !== old) byKey.set(e.key, { ...latest, machines, account, plan });
    else { old.account = account; old.plan = plan; }
  };
  for (const e of Object.values(store ?? {})) add(e);
  for (const report of reports) add(report.entry);
  for (const e of byKey.values()) {
    for (const w of windowsOf(e)) if (w.resets > now) reset = Math.min(reset, w.resets);
    e.plan = planName(e.provider, e.plan, e.account);
    e.windows = windowsOf(e).map((w) => (w.resets && w.resets <= now ? { ...w, used: null, resets: null, rolled: true } : w));
  }
  const rank = (p) => (ORDER.includes(p) ? ORDER.indexOf(p) : ORDER.length);
  const list = [...byKey.values()].sort((a, b) => (a.provider === b.provider ? b.at - a.at : rank(a.provider) - rank(b.provider)));
  last = { list, at: now, reset, saved };
  return list;
}

const who = (e) => e.account?.email || e.account?.name || e.account?.org || (e.machines?.[0] ? e.machines[0] : "this computer");

const left = (w) => (typeof w?.used === "number" ? Math.max(0, Math.min(100, 100 - w.used)) : null);

// How far through its window the clock is (0..1), when the window's length is known.
function elapsed(w, span, now) {
  if (!w?.resets || !span) return null;
  return Math.max(0, Math.min(1, 1 - (w.resets - now) / span));
}

// How far a window runs ahead of its clock, in points (positive: runs out early).
function paceDelta(w, now) {
  const e = elapsed(w, w?.span, now);
  return e === null || typeof w?.used !== "number" ? null : w.used - e * 100;
}

// An account's most urgent window: the least left, an early runner first among equals.
function urgency(e, now) {
  let best = null;
  for (const w of e.windows) {
    const l = left(w);
    if (l === null) continue;
    const score = l - Math.max(0, paceDelta(w, now) ?? 0) / 2;
    if (!best || score < best.score) best = { w, score, left: l };
  }
  return best;
}

// Each window's recent readings of what is left, keyed "account|window", to see how fast it goes.
const READINGS = new Map();
// When a window runs out at its pace over the last two hours, if that comes before it resets.
// Readings are stamped with when the numbers were fetched; a reset (more left, a new reset time) starts over.
function runsOut(key, w, at, now) {
  const l = left(w), k = key + "|" + w.label;
  if (l === null || !at) return null;
  const same = (r) => Math.abs((r.resets ?? 0) - (w.resets ?? 0)) < 5 * 60000 && r.left >= l;
  const list = (READINGS.get(k) ?? []).filter((r) => now - r.at < 2 * 3600000 && same(r));
  if (list.at(-1)?.at !== at) list.push({ at, left: l, resets: w.resets });
  READINGS.set(k, list);
  const used = list[0].left - l, span = at - list[0].at;
  if (used < 2 || span < 10 * 60000) return null; // Too little to tell a pace from noise.
  const end = Math.round(at + (l / used) * span);
  return !w.resets || end < w.resets ? end : null;
}

// Shares every account, most urgent first, with the terminals drawing on it: its own label's
// account, else the account of its provider on its machine. Mods cannot import each other.
function publish() {
  const terms = terminals(), now = Date.now(), list = entries(now, terms), byAddress = new Map(reports.map(r => [r.address, r.entry]));
  const users = new Map(list.map((e) => [e.key, []]));
  for (const a of running(terms, agents(), panes())) {
    const own = byAddress.get(a.address), p = !own && providerOf(a);
    const key = own?.key ?? (p && list.find((e) => e.provider === p && e.machines?.includes(machineOf(a.address)))?.key);
    users.get(key)?.push(a.address);
  }
  const out = list.map((e) => ({
    key: e.key, provider: e.provider, name: PROVIDERS[e.provider]?.name ?? e.provider, plan: e.plan, who: who(e), at: e.at,
    score: urgency(e, now)?.score ?? 101, users: users.get(e.key),
    windows: e.windows.map((w) => ({ label: w.label, left: left(w), resets: w.resets, span: w.span, out: runsOut(e.key, w, e.at, now) })),
  })).sort((a, b) => a.score - b.score);
  if (JSON.stringify(out) !== JSON.stringify(shared(keys.accounts))) setShared(keys.accounts, out);
}

export class Usage {
  constructor(cx) {
    this.asked = shared(keys.refresh);
    this.polled = new Map(); // "machine|provider" -> when it may be asked again
    this.busy = new Set();
    this.errors = new Map(); // "machine|provider" -> why its fallback failed last
    publish();
    cx.timer.every(60000, (cx) => {
      this.fallback(cx);
      publish();
      cx.notify(); // ages and resets move on their own
    });
  }

  update(cx) {
    // The Usage window's refresh: ask every login again, now.
    const asked = shared(keys.refresh);
    if (typeof asked === "number" && asked !== this.asked) {
      this.asked = asked;
      this.fallback(cx, true);
    }
    if (this.firstLook !== true) {
      this.firstLook = true;
      this.fallback(cx);
    }
  }

  // Manual requests join pending work but skip both freshness checks.
  fallback(cx, manual = false) {
    if (!window()) return; // `herdr-app check` renders without a window.
    const now = Date.now();
    const fresh = new Set(), terms = terminals();
    for (const [i, t] of terms.entries()) {
      const e = reportFor(t, i).entry;
      if (e && now - e.at < FRESH_MS) fresh.add(`${machineOf(t.address)}|${e.provider}`);
    }
    const wanted = new Set(), reporting = new Set();
    for (const a of running(terms, agents(), panes())) {
      for (const [p, def] of Object.entries(PROVIDERS)) {
        const job = `${machineOf(a.address)}|${p}`;
        if (!def.is(a)) continue;
        if (!def.fallback) reporting.add(job);
        else if (manual || !fresh.has(job)) wanted.add(job);
      }
    }
    if (manual) {
      // A closed terminal can still have a signed-in account on its last machine.
      for (const e of Object.values(shared(keys.quota) ?? {})) {
        if (!PROVIDERS[e.provider]?.fallback) continue;
        for (const machine of e.machines ?? []) wanted.add(`${machine}|${e.provider}`);
      }
      this.refresh = { pending: new Set(wanted), updated: 0, waiting: reporting.size, failures: [] };
      this.progress();
    }
    for (const job of wanted) {
      if ((!manual && (this.polled.get(job) ?? 0) > now) || this.busy.has(job)) continue;
      this.busy.add(job);
      const [m, provider] = job.split("|");
      cx.spawn(async (cx) => {
        let ok = false;
        try {
          const r = await exec("sh", ["-c", FALLBACK, "sh", provider], { on: m || null });
          const out = JSON.parse(r.stdout || "{}");
          if (out.error || !out.usage) throw Error(out.error || r.stderr || "no answer");
          const windows = PARSE[provider](out.usage);
          if (!windows.some((w) => typeof w.used === "number")) throw Error("no quota windows in the answer");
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
          setShared(keys.quota, { ...(shared(keys.quota) ?? {}), [e.key]: e });
          this.errors.delete(job);
          ok = true;
        } catch (error) {
          this.errors.set(job, `${PROVIDERS[provider].name}${m ? ` on ${m}` : ""}: ${String(error.message ?? error).split("\n")[0].slice(0, 160)}`);
        } finally {
          this.polled.set(job, Date.now() + (ok ? POLL_MS : RETRY_MS));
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
    const { pending, updated, waiting, failures } = this.refresh;
    const done = updated + failures.length;
    const message = pending.size ? `Refreshing ${done} of ${done + pending.size}…`
      : [updated && `${updated} updated`, failures.length && `${failures.length} failed`,
        waiting && `${waiting} awaiting report`].filter(Boolean).join(" · ") || "No active providers";
    setShared(keys.status, { at: Date.now(), busy: pending.size > 0, message, failures: [...failures] });
    if (!pending.size) this.refresh = null;
  }
}

export { PROVIDERS, ORDER, running, providerOf, machineOf, fromLabel, entries, who, left, elapsed, paceDelta, urgency };
