// The foot of the Shepherd sidebar: the focused agent's quota as one line (an agent
// without quota shows only its icon; a plain terminal, or nothing focused, only the
// terminal icon), then Settings, Machines (add a machine) and Commands (the palette).
// Clicking the quota opens the Usage dialog: every account as a row of its windows, with
// resets and pace, filtered by provider and sorted by urgency. A click beside
// it or Esc closes it.
//
// Where the numbers come from, newest first per account:
//   1. `shepherd.quota` labels that `shepherd-report` writes from an agent's status
//      line, on terminals of any connected machine: Claude Code's documented
//      `rate_limits`, and Antigravity's quota summary from its local language
//      server (else its status line's `quota` buckets).
//   2. A fallback on the machine that holds the login, when no label is fresh: its
//      `curl` asks the providers' own usage endpoints (Claude's OAuth usage, ChatGPT's
//      Codex usage, GitHub's Copilot user, OpenCode Go's usage). These are
//      undocumented and may change; the token never leaves that machine. Results are
//      kept in shared("shepherd.quota").
// Remaining quota is shown (100% = untouched), as the status line does. Pace compares
// what is used with how much of the window has gone by: well ahead of the clock runs
// out early. A card's bar marks how much of the window's time is left.

import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { agents, terminals, panes, focused, machines, spaces, exec, run, theme, shared, setShared, openOverlay, closeOverlay, props, window, home, layout, updates } from "herdr";
import { PARSE, bucketWindows, planName, mainWindows, toMs, win, windowsOf } from "./parse.js";

const STORE = "shepherd.quota";
const ACCOUNTS = "shepherd.quota.accounts"; // every account and its users, for other mods to show
const FRESH_MS = 10 * 60000; // a label newer than this needs no fallback
const POLL_MS = 5 * 60000; // fallback at most this often per machine and provider
const RETRY_MS = 30 * 60000; // after a failed fallback (no login, no curl/jq)
const STALE_MS = 30 * 60000; // older numbers are marked as such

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
function running() {
  const byAddress = new Map();
  for (const a of agents()) if (a.address) byAddress.set(a.address, a);
  const terminalByAddress = new Map(terminals().map((t) => [t.address, t]));
  for (const p of panes()) {
    if (!p.terminal || byAddress.has(p.terminal)) continue;
    byAddress.set(p.terminal, { ...terminalByAddress.get(p.terminal), address: p.terminal, program: p.program });
  }
  for (const t of terminals()) if (t.address && !byAddress.has(t.address)) byAddress.set(t.address, t);
  return [...byAddress.values()];
}
const providerOf = (a) => (a ? Object.keys(PROVIDERS).find((p) => PROVIDERS[p].is(a)) : undefined);

// In display order. `fallback`: asked on the login's machine when no label is fresh.
const PROVIDERS = {
  claude: { name: "Claude", app: "Claude Code", fallback: true, is: runs(/^claude([- ]code)?$/i) },
  codex: { name: "Codex", app: "Codex", fallback: true, is: runs(/^codex$/i) },
  copilot: { name: "Copilot", app: "GitHub Copilot", fallback: true, is: runs(/copilot/i) },
  opencode: { name: "OpenCode", app: "OpenCode", fallback: true, is: runs(/^open ?code$/i) },
  // Only shepherd-report brings its quota: from its language server while agy runs,
  // else from its status line.
  antigravity: { name: "Antigravity", app: "Antigravity CLI", fallback: false, is: runs(/antigravity|^agy$/i) },
};
const ORDER = Object.keys(PROVIDERS);

const REFRESH = "shepherd.quota.refresh";
const STATUS = "shepherd.quota.status";

// The foot's buttons, as in jotyy/herdr-ovis-studio: Machines opens Herdr's shipped
// machine-add mod.
const ACTIONS = {
  settings: () => run("app.settings"),
  overview: () => run("mod.open", { name: "shepherd-overview" }),
  machines: () => run("mod.open", { name: "machine-add" }),
};

function findSidebar(node) {
  if (node?.id === "sidebar") return node;
  for (const child of node?.children ?? []) {
    const found = findSidebar(child);
    if (found) return found;
  }
  return null;
}

const machineOf = (address) => (address?.includes("/") ? address.slice(0, address.indexOf("/")) : "");

function jsonLabel(terminal, key) {
  const raw = terminal?.labels?.[key];
  if (typeof raw !== "string" || !raw) return null;
  try {
    const value = JSON.parse(raw);
    return value && typeof value === "object" ? value : null;
  } catch {
    return null;
  }
}

const accountKey = (provider, account, machine) => `${provider}:${account?.id || account?.email || `@${machine}`}`;

// One account's numbers from a `shepherd.quota` label.
function fromLabel(terminal) {
  const q = jsonLabel(terminal, "shepherd.quota");
  if (!q || !PROVIDERS[q.provider]) return null;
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

// Status lines can have newer numbers but less plan information than the usage endpoint.
function entries(now) {
  const byKey = new Map();
  const add = (e) => {
    if (!e) return;
    const old = byKey.get(e.key);
    const machines = [...new Set([...(old?.machines ?? []), ...(e.machines ?? [])])];
    const [latest, prior] = old && old.at >= e.at ? [old, e] : [e, old];
    const sameOrg = !latest.account?.org || !prior?.account?.org || latest.account.org === prior.account.org;
    const previous = sameOrg ? prior : null;
    const account = { ...previous?.account, ...latest.account };
    byKey.set(e.key, { ...latest, account, machines, plan: latest.plan ?? previous?.plan });
  };
  for (const e of Object.values(shared(STORE) ?? {})) add(e);
  for (const t of terminals()) add(fromLabel(t));
  for (const e of byKey.values()) {
    e.plan = planName(e.provider, e.plan, e.account);
    e.windows = windowsOf(e).map((w) => (w.resets && w.resets <= now ? { ...w, used: null, resets: null, rolled: true } : w));
  }
  const rank = (p) => (ORDER.includes(p) ? ORDER.indexOf(p) : ORDER.length);
  return [...byKey.values()].sort((a, b) => (a.provider === b.provider ? b.at - a.at : rank(a.provider) - rank(b.provider)));
}

// What the foot shows for the focused pane: quota when supported, otherwise its live context.
function pathLabel(path) {
  if (!path) return "";
  const h = home();
  if (h && path.replace(/[\\/]+$/, "") === h.replace(/[\\/]+$/, "")) return "~";
  const clean = path.replace(/[\\/]+$/, "");
  return clean.split(/[\\/]/).at(-1) || path;
}

function subject(list) {
  const f = focused();
  if (!f) return { terminal: true, label: "Terminal", cwd: null };
  const pane = f.pane ? panes().find((p) => p.pane === f.pane) : null;
  const address = pane?.terminal ?? f.terminal ?? f.agent;
  const terminal = address && terminals().find((t) => t.address === address);
  const own = terminal && fromLabel(terminal);
  if (own) return { entry: list.find((e) => e.key === own.key) ?? own };
  const agent = address && (agents().find((a) => a.address === address)
    ?? { ...terminal, address, program: pane?.program });
  const program = agent?.program ?? pane?.program;
  const cwd = pane?.cwd ?? f.cwd ?? terminal?.cwd ?? null;
  const name = program?.name || "Terminal";
  const label = [name, pathLabel(cwd)].filter(Boolean).join(" · ");
  const provider = providerOf(agent);
  if (provider) {
    const m = machineOf(address);
    const same = list.find((e) => e.provider === provider && e.machines?.includes(m));
    return same ? { entry: same } : { provider, machine: m, program, cwd, label };
  }
  if (program?.icon && !program.shell) return { program, cwd, label };
  return { terminal: true, program, cwd, label };
}

function ago(ms, now) {
  const m = Math.round((now - ms) / 60000);
  return m < 1 ? "just now" : m < 60 ? `${m}m ago` : m < 48 * 60 ? `${Math.round(m / 60)}h ago` : `${Math.round(m / 1440)}d ago`;
}

function inTime(ms, now) {
  if (!ms) return null;
  const m = Math.max(0, Math.round((ms - now) / 60000));
  return m < 60 ? `${m}m` : m < 48 * 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${Math.round(m / 1440)}d`;
}

const who = (e) => e.account?.email || e.account?.name || e.account?.org || (e.machines?.[0] ? e.machines[0] : "this computer");

const left = (w) => (typeof w?.used === "number" ? Math.max(0, Math.min(100, 100 - w.used)) : null);
const leftColor = (t, l) => (l === null ? t.dim : l <= 10 ? t.blocked : l <= 50 ? t.ansi3 ?? t.working : t.accent);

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

function pace(w, span, now) {
  const e = elapsed(w, span, now);
  if (e === null || typeof w.used !== "number") return null;
  const d = w.used - e * 100;
  return d > 10 ? "ahead of pace" : d < -10 ? "under pace" : "on pace";
}

// A program's icon from the app's program table: a one-color glyph or a picture.
function programIcon(t, p, size) {
  if (!p?.icon) return null;
  return p.tint ? svg(p.icon).size(size).flex_none().text_color(t.foreground) : image(p.icon).w(size).h(size).flex_none();
}

// A plain shell's badge, as the Shepherd sidebar draws it.
const terminalIcon = (t, size) => div().size(size).flex_none().flex().items_center().justify_center()
  .rounded(3).border(1.5).border_color(t.input ?? t.border).text_size(size * 0.47).font_bold().text_color(t.dim).child(">_");

// The provider's program icon from a running agent, else its initial.
function providerIcon(t, provider, size) {
  const p = running().find((a) => a.program?.icon && PROVIDERS[provider]?.is(a))?.program;
  if (p?.icon) return p.tint ? svg(p.icon).size(size).flex_none().text_color(t.foreground) : image(p.icon).w(size).h(size).flex_none();
  return div().size(size).flex_none().flex().items_center().justify_center().text_size(size * 0.6).font_bold().text_color(t.foreground)
    .child((PROVIDERS[provider]?.name ?? provider)[0]?.toUpperCase() ?? "?");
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
  const now = Date.now(), list = entries(now), byAddress = new Map(terminals().map((t) => [t.address, t]));
  const users = new Map(list.map((e) => [e.key, []]));
  for (const a of running()) {
    const own = fromLabel(byAddress.get(a.address)), p = providerOf(a);
    const key = own?.key ?? (p && list.find((e) => e.provider === p && e.machines?.includes(machineOf(a.address)))?.key);
    users.get(key)?.push(a.address);
  }
  const out = list.map((e) => ({
    key: e.key, provider: e.provider, name: PROVIDERS[e.provider]?.name ?? e.provider, plan: e.plan, who: who(e), at: e.at,
    score: urgency(e, now)?.score ?? 101, users: users.get(e.key),
    windows: e.windows.map((w) => ({ label: w.label, left: left(w), resets: w.resets, span: w.span, out: runsOut(e.key, w, e.at, now) })),
  })).sort((a, b) => a.score - b.score);
  if (JSON.stringify(out) !== JSON.stringify(shared(ACCOUNTS))) setShared(ACCOUNTS, out);
}

export default class Quota extends View {
  init(_props, cx) {
    if (props()?.all) {
      this.expanded = new Set();
      this.handle = cx.focus_handle();
      try {
        const saved = JSON.parse(localStorage.getItem("usage.view") ?? "{}");
        this.filter = saved.filter ?? "all";
        this.sort = saved.sort ?? "urgent";
      } catch {
        this.filter = "all";
        this.sort = "urgent";
      }
      this.handle.focus(); // Esc, and the filter keys stay out of the terminal below
      cx.timer.every(60000, (cx) => cx.notify()); // ages and resets move on their own
      return;
    }
    this.asked = shared(REFRESH);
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

  // Manual requests join pending work but skip both freshness checks.
  fallback(cx, manual = false) {
    if (!window()) return; // `herdr-app check` renders without a window.
    const now = Date.now();
    const fresh = new Set();
    for (const t of terminals()) {
      const e = fromLabel(t);
      if (e && now - e.at < FRESH_MS) fresh.add(`${machineOf(t.address)}|${e.provider}`);
    }
    const wanted = new Set(), reporting = new Set();
    for (const a of running()) {
      for (const [p, def] of Object.entries(PROVIDERS)) {
        const job = `${machineOf(a.address)}|${p}`;
        if (!def.is(a)) continue;
        if (!def.fallback) reporting.add(job);
        else if (manual || !fresh.has(job)) wanted.add(job);
      }
    }
    if (manual) {
      // A closed terminal can still have a signed-in account on its last machine.
      for (const e of Object.values(shared(STORE) ?? {})) {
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
          setShared(STORE, { ...(shared(STORE) ?? {}), [e.key]: e });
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
    setShared(STATUS, { at: Date.now(), busy: pending.size > 0, message, failures: [...failures] });
    if (!pending.size) this.refresh = null;
  }

  // The foot's one line: icon, then what each window has left as a short bar.
  compact(t, e) {
    const mini = (id, label, w) => {
      const u = left(w);
      return h_flex().id(id).flex_1().min_w(0).gap(5).items_center().text_size(11)
        .child(div().min_w(14).flex_none().text_color(t.dim).child(label))
        // Only the bar shrinks; labels and percentages keep their space.
        .child(div().relative().flex_1().min_w(0).h(4).rounded(2).bg(t.border).overflow_hidden()
          .child(div().absolute().left(0).top(0).h_full().w(`${u ?? 0}%`).rounded(2).bg(leftColor(t, u))))
        .child(div().w(30).flex_none().text_right().text_color(leftColor(t, u)).child(u === null ? "–" : `${Math.round(u)}%`));
    };
    // Windows with a short name first; else (only a model's own limits, say) the first ones.
    const named = e.windows.filter((w) => w.short);
    const shown = (named.length ? named : e.windows).slice(0, 2);
    return h_flex().w_full().gap(10).items_center().min_w(0).overflow_hidden()
      .child(providerIcon(t, e.provider, 14))
      .children(shown.map((w) => mini(`${e.key}-${w.id}`, w.short ?? w.label, w)))
      .when(e.provider === "antigravity" && e.windows.length > shown.length, (el) =>
        el.child(div().flex_none().text_size(10).text_color(t.dim).child(`+${e.windows.length - shown.length}`)));
  }

  saveView() {
    try { localStorage.setItem("usage.view", JSON.stringify({ filter: this.filter, sort: this.sort })); } catch {}
  }

  // One window's cell: its label and reset over a bar (marked where the window's time is)
  // and what is left.
  cell(t, id, w, now) {
    const u = left(w);
    const gone = elapsed(w, w.span, now);
    const mark = gone === null ? null : 1 - gone;
    const resets = inTime(w.resets, now);
    const d = paceDelta(w, now);
    const early = d !== null && d > 10;
    return v_flex().id(id).flex_1().min_w(0).gap(3)
      .tooltip(w.rolled ? "Window reset · awaiting update" : u === null ? `${w.label}: no data` : `${w.label}: ${Math.round(u)}% left${resets ? ` · resets in ${resets}` : w.rolled ? " · window reset" : ""}${mark !== null ? ` · ${Math.round(mark * 100)}% of the window's time left` : ""}${d !== null ? ` · ${pace(w, w.span, now)}` : ""}`)
      .child(h_flex().gap(4).items_center().text_size(10.5)
        .child(div().flex_none().font_medium().text_color(t.muted).child(w.label))
        .child(div().flex_1().min_w(0).truncate().text_right().text_color(t.dim).child(w.rolled ? "Awaiting update" : resets ? `↻ ${resets}` : "")))
      .child(h_flex().gap(6).items_center()
        .child(div().relative().flex_1().min_w(0).h(6).rounded(3).bg(t.border)
          .child(div().h_full().w(`${u ?? 0}%`).rounded(3).bg(leftColor(t, u)))
          .when(mark !== null, (el) => el.child(div().absolute().top(-2).bottom(-2).w(2).rounded(1).bg(t.foreground).opacity(0.55).left(`${mark * 100}%`))))
        .child(div().w(34).flex_none().text_right().text_size(12).font_semibold().text_color(u === null ? t.dim : early ? t.blocked : t.foreground)
          .child(u === null ? "–" : `${Math.round(u)}%`)));
  }

  // One account: who and which plan, then a cell per window; click to see more.
  accountRow(t, e, now) {
    const stale = now - e.at > STALE_MS;
    const open = this.expanded.has(e.key);
    const name = e.account?.email || e.account?.name || who(e);
    const plan = e.plan ?? PROVIDERS[e.provider]?.name ?? e.provider;
    const org = e.account?.org;
    const where = (e.machines ?? []).map((m) => m || "this computer").join(", ");
    const windowRows = [];
    for (let i = 0; i < e.windows.length; i += 2) {
      windowRows.push(e.windows.slice(i, i + 2));
    }
    const fact = (label, value) => h_flex().gap(8).text_size(11).child(div().w(80).flex_none().text_color(t.dim).child(label)).child(div().flex_1().min_w(0).text_color(t.muted).child(value));
    return v_flex().id(`acct-${e.key}`).flex_none().rounded(8).px(10).py(8).gap(8)
      .when(open, (el) => el.bg(t.raised ?? t.hover))
      .hover((s) => s.bg(t.hover))
      .cursor_pointer()
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => {
        open ? this.expanded.delete(e.key) : this.expanded.add(e.key);
        cx.notify();
      })
      .child(h_flex().gap(12).items_start().min_w(0)
        .child(div().size(28).flex_none().rounded(7).bg(t.hover).flex().items_center().justify_center().child(providerIcon(t, e.provider, 16)))
        .child(v_flex().w(190).flex_none().min_w(0).gap(1).tooltip(`${plan} · ${name}`)
          .child(div().min_w(0).truncate().text_size(12.5).font_semibold().text_color(t.foreground).child(plan))
          .child(h_flex().gap(6).items_center().min_w(0)
            .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.muted).child(name))
            .child(div().flex_none().text_size(10.5).text_color(stale ? t.blocked : t.dim).child(ago(e.at, now)))))
        .child(v_flex().flex_1().min_w(0).gap(8)
          .when(!e.windows.length, (el) => el.child(div().text_size(11).text_color(t.dim).child("No limits reported")))
          .children(windowRows.map((windows) =>
            h_flex().w_full().gap(12)
              .children(windows.map((w) => this.cell(t, `${e.key}-${w.id}`, w, now)))
              .when(windows.length === 1, (row) => row.child(div().flex_1().min_w(0)))))))
      .when(open, (el) => el.child(v_flex().pl(40).gap(3)
        .when(Boolean(org && org !== name), (el) => el.child(fact("Organization", org)))
        .child(fact("Machines", where || "—"))
        .child(fact("Source", e.source === "usage endpoint" ? "Usage API" : e.source ?? "—"))));
  }

  // The Usage dialog: a title bar, filters, the most urgent window, then the accounts.
  usageWindow(t, list, now) {
    const stop = (_e, cx) => cx.stop_propagation();
    const counts = new Map();
    for (const e of list) counts.set(e.provider, (counts.get(e.provider) ?? 0) + 1);
    if (this.filter !== "all" && !counts.has(this.filter)) this.filter = "all";
    const shown = list.filter((e) => this.filter === "all" || e.provider === this.filter);
    const scored = shown.map((e) => ({ e, u: urgency(e, now) }))
      .sort((a, b) => (a.u?.score ?? Infinity) - (b.u?.score ?? Infinity));
    const rows = this.sort === "urgent" ? scored.map(x => x.e) : shown;
    const top = scored.find(({ e, u }) => u && now - e.at <= STALE_MS
      && (u.left <= 10 || paceDelta(u.w, now) > 10));
    const stale = shown.filter(e => now - e.at > STALE_MS).length;
    const status = shared(STATUS);
    const recent = status && now - status.at < 60000;
    const summary = recent ? status.message : [
      `${shown.length} account${shown.length === 1 ? "" : "s"}`, stale && `${stale} stale`,
    ].filter(Boolean).join(" · ");
    const chip = (id, label, n) => {
      const on = this.filter === id;
      return h_flex().id(`chip-${id}`).h(24).px(9).gap(5).flex_none().items_center().rounded(12)
        .border(1).border_color(on ? t.accent : t.border).bg(on ? t.accent + "1f" : t.popover)
        .text_size(11.5).text_color(on ? t.foreground : t.muted).cursor_pointer()
        .hover((s) => s.bg(t.hover))
        .on_mouse_down("left", stop)
        .on_click((_e, cx) => { this.filter = id; this.saveView(); cx.notify(); })
        .when(id !== "all", (el) => el.child(providerIcon(t, id, 12)))
        .child(label)
        .child(div().text_color(t.dim).child(String(n)));
    };
    const iconButton = (id, tip, child, action) => div().id(id).size(26).flex_none().flex().items_center().justify_center().rounded(6)
      .text_color(t.dim).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground)).tooltip(tip)
      .on_mouse_down("left", stop).on_click((_e, cx) => action(cx)).child(child);
    const providerOrder = ORDER.filter((p) => counts.has(p));
    const topLeft = top && top.u.left;
    const topPace = top && paceDelta(top.u.w, now);
    return v_flex()
      .id("usage")
      .size_full()
      .bg(t.popover)
      .track_focus(this.handle)
      .on_key_down((e) => { if (e.key === "escape") closeOverlay(props().overlay); })
      .child(h_flex().h(44).flex_none().px(14).gap(10).items_center().border_b(1).border_color(t.border)
        .child(div().text_size(14).font_semibold().text_color(t.foreground).child("Usage"))
        .child(div().flex_1().min_w(0).truncate().text_size(11.5)
          .text_color((recent ? status.failures.length : stale) ? t.blocked : t.dim)
          .when(Boolean(recent && status.failures.length), el => el.tooltip(status.failures.join("\n")))
          .child(summary))
        .child(iconButton("usage-refresh", "Refresh usage", svg("mods/shepherd-quota/icons/refresh.svg").size(14)
          .text_color(recent && status.busy ? t.border : t.dim), (cx) => {
          if (recent && status.busy) return;
          setShared(REFRESH, Math.max(Date.now(), (shared(REFRESH) ?? 0) + 1));
          cx.notify();
        }))
        .child(iconButton("usage-close", "Close", svg("mods/shepherd-quota/icons/x.svg").size(14), () => closeOverlay(props().overlay))))
      .child(h_flex().flex_none().px(14).py(10).gap(6).items_center().flex_wrap()
        .child(chip("all", "All", list.length))
        .children(providerOrder.map((p) => chip(p, PROVIDERS[p].name, counts.get(p))))
        .child(div().flex_1())
        .child(h_flex().id("usage-sort").h(24).px(8).gap(4).flex_none().items_center().rounded(6).text_size(11.5).text_color(t.muted)
          .cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_mouse_down("left", stop)
          .on_click((_e, cx) => { this.sort = this.sort === "urgent" ? "provider" : "urgent"; this.saveView(); cx.notify(); })
          .child(this.sort === "urgent" ? "Most urgent" : "By provider")
          .child(svg("mods/shepherd-quota/icons/arrow-up-down.svg").size(12))))
      .when(Boolean(top), (el) => el.child(h_flex().flex_none().mx(14).mb(8).px(10).py(7).gap(8).items_center().rounded(8)
        .bg(t.blocked + "10").border(1).border_color(t.blocked + "33").text_size(11.5)
        .id("usage-warning").cursor_pointer().tooltip("Show account details")
        .on_mouse_down("left", stop)
        .on_click((_e, cx) => {
          this.filter = top.e.provider;
          this.sort = "urgent";
          this.expanded.add(top.e.key);
          cx.notify();
        })
        .child(providerIcon(t, top.e.provider, 14))
        .child(div().flex_none().font_medium().text_color(t.foreground).child(`${top.u.w.label} ${Math.round(topLeft)}% left`))
        .child(div().flex_1().min_w(0).truncate().text_color(t.muted)
          .child(`${top.e.plan || PROVIDERS[top.e.provider].name} · ${who(top.e)}`))
        .child(div().flex_none().text_color(t.muted).child([
          topLeft > 0 && topPace > 10 && "May run out early",
          top.u.w.resets && `↻ ${inTime(top.u.w.resets, now)}`,
        ].filter(Boolean).join(" · ")))))
      .child(v_flex().id("usage-list").flex_1().min_h(0).px(6).pb(10).gap(2).overflow_y_scrollbar()
        .when(list.length === 0, (el) => el.child(div().p(10).text_size(12).text_color(t.dim).child("No usage yet. Claude Code and Antigravity report it through shepherd-report in their status line; Codex, Copilot and OpenCode Go are asked on the machine they run on.")))
        .children(this.sort === "urgent" || this.filter !== "all"
          ? rows.map((e) => this.accountRow(t, e, now))
          : providerOrder.flatMap((p) => [
            div().flex_none().px(10).pt(8).pb(2).text_size(10.5).font_medium().text_color(t.dim).child(PROVIDERS[p].name.toUpperCase()),
            ...rows.filter((e) => e.provider === p).map((e) => this.accountRow(t, e, now)),
          ])));
  }

  footButton(t, id, tip, iconName, label, action) {
    return h_flex().id(id).h(28).px(label ? 8 : 0).when(!label, (el) => el.w(28).justify_center()).gap(8).flex_none().items_center().rounded(6)
      .text_size(12.5).text_color(t.muted).cursor_pointer()
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .tooltip(tip)
      .on_click(() => action())
      .child(svg(`mods/shepherd-quota/icons/${iconName}.svg`).size(15))
      .when(Boolean(label), (el) => el.child(label));
  }

  machineMenu(t) {
    const close = () => closeOverlay(props().overlay);
    const active = spaces().find((space) => space.active)?.machine ?? null;
    const byMachine = new Map([[null, null]]);
    for (const space of spaces()) {
      const name = space.machine ?? null;
      if (!byMachine.get(name) || space.active) byMachine.set(name, space);
    }
    for (const machine of machines()) if (machine.name && !byMachine.has(machine.name)) byMachine.set(machine.name, null);
    const choices = [...byMachine].sort(([a], [b]) => a === null ? -1 : b === null ? 1 : a.localeCompare(b));
    const row = (id, label, icon, checked, action) => h_flex().id(id).h(28).px(8).gap(8).flex_none().items_center().rounded(6)
      .text_size(12.5).text_color(t.muted).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click(action)
      .child(svg(`mods/workspace-chrome/${icon}.svg`).size(14).flex_none())
      .child(div().flex_1().min_w(0).truncate().child(label))
      .when(checked, (el) => el.child(svg("mods/workspace-chrome/check.svg").size(14).flex_none()));
    return v_flex().id("machine-menu").size_full().min_h(0).p(5).gap(1).bg(t.popover).text_size(12.5)
      .on_key_down((e) => { if (e.key === "escape") close(); })
      .children([
        ...choices.map(([name, space]) => row(`machine-choice-${name ?? "local"}`, name ?? "This computer", name ? "server" : "monitor", name === active, () => {
          close();
          if (space) run("space.select", { id: space.id });
          else run("space.new", { machine: name ?? "" });
        })),
        div().h(1).mx(4).my(3).flex_none().bg(t.border),
        row("machine-add", "Add machine", "plus", false, () => { close(); ACTIONS.machines(); }),
        row("machine-manage", "Manage machines", "settings", false, () => { close(); run("app.settings", { section: "machines" }); }),
      ]);
  }

  machineButton(t, narrow) {
    const machine = spaces().find((space) => space.active)?.machine ?? null;
    const count = new Set([null, ...spaces().map((space) => space.machine ?? null), ...machines().map((item) => item.name).filter(Boolean)]).size;
    return h_flex().id("machines").h(28).min_w(0).gap(7).items_center().rounded(6)
      .when(narrow, (el) => el.w(22).flex_none().justify_center())
      .when(!narrow, (el) => el.flex_1().px(8))
      .text_size(12.5).text_color(t.muted).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
      .tooltip(machine ?? "This computer")
      .on_click(() => openOverlay({ mod: "shepherd-quota", kind: "popup", width: 240, height: Math.min(360, 79 + count * 29), props: { machineMenu: true } }))
      .child(svg(`mods/workspace-chrome/${machine ? "server" : "monitor"}.svg`).size(14).flex_none())
      .when(!narrow, (el) => el.child(div().flex_1().min_w(0).truncate().child(machine ?? "This computer"))
        .child(svg("mods/workspace-chrome/chevron-down.svg").size(12).flex_none()));
  }

  openAll(count) {
    openOverlay({ mod: "shepherd-quota", kind: "dialog", width: 640, height: Math.min(680, 150 + Math.max(1, count) * 58), props: { all: true } });
  }

  render(cx) {
    const t = theme();
    const now = Date.now();
    const list = entries(now);
    if (props()?.machineMenu) return this.machineMenu(t);
    if (props()?.all) return this.usageWindow(t, list, now);
    // The Usage window's refresh: ask every login again, now.
    const asked = shared(REFRESH);
    if (typeof asked === "number" && asked !== this.asked) {
      this.asked = asked;
      this.fallback(cx, true);
    }
    if (this.firstLook !== true) {
      this.firstLook = true;
      this.fallback(cx);
    }
    const focus = subject(list);
    // The rail (a sidebar under 160 px): the quota's icon, then the two buttons side by side.
    const narrow = (findSidebar(layout())?.size?.px ?? 268) < 160;
    const settings = this.footButton(t, "settings", "Settings", "settings", null, ACTIONS.settings).relative()
      .when(narrow, (el) => el.w(22))
      .when(Boolean(updates()?.app?.ready), (el) => el.child(div().absolute().top(4).right(4).size(5).rounded_full().bg(t.accent)));
    const line = narrow ? h_flex().flex_1().justify_center().child(focus.entry ? providerIcon(t, focus.entry.provider, 14) : focus.provider ? (programIcon(t, focus.program, 14) ?? providerIcon(t, focus.provider, 14)) : terminalIcon(t, 14))
      : focus.entry ? div().flex_1().min_w(0).child(this.compact(t, focus.entry))
      : focus.provider ? h_flex().flex_1().min_w(0).gap(8).items_center()
        .child(programIcon(t, focus.program, 14) ?? providerIcon(t, focus.provider, 14))
        .child(div().min_w(0).truncate().text_size(11).text_color(t.dim).child("Waiting for quota"))
      : h_flex().flex_1().min_w(0).gap(8).items_center()
        .child(focus.program?.icon && !focus.program.shell ? programIcon(t, focus.program, 14) : terminalIcon(t, 14))
        .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(focus.label || "Terminal"));
    const tooltip = focus.entry ? `Usage of every account${now - focus.entry.at > STALE_MS ? ` · stale data, updated ${ago(focus.entry.at, now)}` : ""}`
      : focus.provider ? (this.errors?.get(`${focus.machine}|${focus.provider}`)
        || (PROVIDERS[focus.provider].fallback ? "Waiting for quota data" : `Waiting for quota data from ${PROVIDERS[focus.provider].app}'s status line`))
      : `No quota source · ${focus.label || "Terminal"}${focus.cwd ? ` · ${focus.cwd}` : ""}`;
    return v_flex()
      .id("foot")
      .size_full()
      .px(8)
      .py(4)
      .justify_end()
      .bg(t.chrome)
      .border_t(1)
      .border_color(t.border)
      .shadow_md()
      .when(narrow, (el) => el.px(0))
      .child(h_flex()
        .id("quota")
        .h(28)
        .px(narrow ? 0 : 8)
        .flex_none()
        .items_center()
        .rounded(6)
        .cursor_pointer()
        .hover((s) => s.bg(t.hover))
        .tooltip(tooltip)
        .on_click(() => this.openAll(list.length))
        .child(line))
      .child(h_flex().h(28).flex_none().items_center().gap(2).when(narrow, (el) => el.justify_center())
        .child(this.machineButton(t, narrow))
        .child(this.footButton(t, "overview", "Overview", "overview", null, ACTIONS.overview).when(narrow, (el) => el.w(22)))
        .child(settings));
  }
}
