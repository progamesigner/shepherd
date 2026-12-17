// Single source of truth for agent provider detection, plan/model naming, and quota parsing.
// Pure ESM with no host imports so mods, CLI, and tests share one implementation.

const HOUR = 3600 * 1000;
const SPAN = { five_hour: 5 * HOUR, seven_day: 7 * 24 * HOUR, day: 24 * HOUR };

const baseName = v => (typeof v === "string" ? v.split(/[\\/]/).at(-1) : null);

export const runs = re => a => [
  a?.app, a?.agent, a?.program?.key, a?.program?.name,
  a?.foreground?.name, baseName(a?.foreground?.argv?.[0]), baseName(a?.argv?.at?.(-1)),
].some(v => typeof v === "string" && re.test(v));

// In display order. `fallback`: queried on the login's machine when no label is fresh.
export const PROVIDERS = {
  claude: { name: "Claude", app: "Claude Code", fallback: true, is: runs(/^claude([- ]code)?$/i) },
  codex: { name: "Codex", app: "Codex", fallback: true, is: runs(/^codex$/i) },
  copilot: { name: "Copilot", app: "GitHub Copilot", fallback: true, is: runs(/copilot/i) },
  opencode: { name: "OpenCode", app: "OpenCode", fallback: true, is: runs(/^open ?code$/i) },
  antigravity: { name: "Antigravity", app: "Antigravity CLI", fallback: false, is: runs(/antigravity|^agy$/i) },
};

export const ORDER = Object.keys(PROVIDERS);

export const providerOf = a => (a ? ORDER.find(p => PROVIDERS[p].is(a)) : undefined);

const CHAT_AGENT = /claude|codex|copilot|antigravity|\bagy\b|opencode/i;
export const isChatAgent = p =>
  Boolean(p?.terminal) && [p.app, p.program?.key, p.program?.name].some(v => typeof v === "string" && CHAT_AGENT.test(v));

export const accountKey = (provider, account, machine) =>
  `${provider}:${account?.id || account?.email || `@${machine}`}`;

// Seconds, milliseconds, or ISO date string -> epoch milliseconds or null.
export function toMs(value) {
  if (typeof value === "number") return value < 1e12 ? value * 1000 : value;
  if (typeof value === "string") {
    const ms = Date.parse(value);
    return Number.isNaN(ms) ? null : ms;
  }
  return null;
}

export const win = (used, resets) => (typeof used === "number" ? { used, resets: toMs(resets) } : null);
export const cap = s => (s ? s.replace(/^\w/, c => c.toUpperCase()) : s);

function scopeModelName(kind, scope) {
  const named = typeof scope === "string" ? scope
    : scope && typeof scope === "object"
      ? scope.display_name ?? scope.name ?? scope.model ?? scope.model_family ?? Object.values(scope).find(v => typeof v === "string")
      : null;
  if (typeof named === "string" && named.trim()) {
    return cap(named.trim().replace(/^claude[-_ ]/i, "").replace(/[-_]/g, " "));
  }
  return cap(kind.replace(/^(weekly|seven_day)_/, ""));
}

function monthSpan(resets) {
  if (!resets) return 30 * SPAN.day;
  const start = new Date(resets);
  start.setUTCMonth(start.getUTCMonth() - 1);
  return resets - start.getTime();
}

const windowOf = (id, label, short, w, span) => ({
  id, label, short, span, used: w?.used ?? null, resets: w?.resets ?? null,
});

const known = w => typeof w?.used === "number";

export const mainWindows = (five, seven, models = []) => [
  ...(known(five) ? [windowOf("5h", "5h", "5h", five, SPAN.five_hour)] : []),
  ...(known(seven) ? [windowOf("7d", "7d", "7d", seven, SPAN.seven_day)] : []),
  ...models.filter(known).map(m => windowOf(m.label, m.label, null, m, SPAN.seven_day)),
];

export const windowsOf = e => (Array.isArray(e.windows) ? e.windows : mainWindows(e.five_hour, e.seven_day, e.models));

const PERIOD = { "5h": 5 * HOUR, five_hour: 5 * HOUR, daily: SPAN.day, weekly: SPAN.seven_day, monthly: 30 * SPAN.day };
const periodShort = span =>
  (span === SPAN.seven_day ? "7d" : span === SPAN.day ? "1d" : span === 30 * SPAN.day ? "Mo" : span ? `${Math.round(span / HOUR)}h` : "");

export function bucketWindows(list) {
  const rows = list.map(w => {
    const id = String(w.id ?? "");
    const period = String(w.window ?? id.match(/[-_](weekly|daily|monthly|\d+h)$/i)?.[1] ?? "").toLowerCase();
    const span = PERIOD[period] ?? (/^(\d+)h$/.test(period) ? Number(period.slice(0, -1)) * HOUR : null);
    const base = id.replace(/[-_](weekly|daily|monthly|\d+h)$/i, "") || id;
    const group = base.length <= 3 ? base.toUpperCase() : cap(base.replace(/[-_]/g, " "));
    return { id, group, span, w };
  });
  const many = g => rows.filter(r => r.group === g).length > 1;
  const gemini = r => (/gemini/i.test(r.id) ? 0 : 1);
  return rows
    .sort((a, b) => gemini(a) - gemini(b) || (a.span ?? Infinity) - (b.span ?? Infinity))
    .map(r => {
      const label = many(r.group) ? `${r.group} ${periodShort(r.span)}` : r.group;
      const short = many(r.group)
        ? (gemini(r) === 0 || !rows.some(x => gemini(x) === 0) ? periodShort(r.span) : null)
        : r.group.length <= 3 ? r.group : r.group[0];
      return windowOf(r.id, label, short, win(r.w.used, r.w.resets), r.span);
    });
}

export function parseClaude(usage) {
  const limits = Array.isArray(usage?.limits) ? usage.limits : [];
  const find = kind => limits.find(l => l.kind === kind && typeof l.percent === "number");
  const session = find("session"), weekly = find("weekly_all");
  const models = limits
    .filter(l => /^weekly_/.test(l.kind) && l.kind !== "weekly_all" && typeof l.percent === "number")
    .map(l => ({ label: scopeModelName(l.kind, l.scope), ...win(l.percent, l.resets_at) }));
  if (!limits.length) {
    for (const [k, v] of Object.entries(usage ?? {})) {
      if (/^seven_day_./.test(k) && typeof v?.utilization === "number") {
        models.push({ label: scopeModelName(k), ...win(v.utilization, v.resets_at) });
      }
    }
  }
  return mainWindows(
    session ? win(session.percent, session.resets_at) : win(usage?.five_hour?.utilization, usage?.five_hour?.resets_at),
    weekly ? win(weekly.percent, weekly.resets_at) : win(usage?.seven_day?.utilization, usage?.seven_day?.resets_at),
    models,
  );
}

export function parseCodex(usage) {
  return [usage?.rate_limit?.primary_window, usage?.rate_limit?.secondary_window]
    .filter(w => typeof w?.used_percent === "number" && w.limit_window_seconds > 0)
    .map(w => {
      const span = w.limit_window_seconds * 1000;
      const name = periodShort(span);
      const resets = w.reset_at ?? (typeof w.reset_after_seconds === "number" ? Date.now() / 1000 + w.reset_after_seconds : null);
      return windowOf(name, name, name, win(w.used_percent, resets), span);
    })
    .sort((a, b) => a.span - b.span);
}

export function parseCopilot(usage) {
  const resets = toMs(usage?.quota_reset_date_utc ?? usage?.quota_reset_date);
  const names = { premium_interactions: ["Premium", "Mo"], chat: ["Chat", null], completions: ["Completions", null] };
  return Object.entries(usage?.quota_snapshots ?? {})
    .filter(([, q]) => q && !q.unlimited && typeof q.percent_remaining === "number")
    .sort(([a], [b]) => (b === "premium_interactions") - (a === "premium_interactions"))
    .map(([id, q]) => {
      const [label, short] = names[id] ?? [cap(id.replace(/_/g, " ")), null];
      return windowOf(id, label, short, win(Math.round((100 - q.percent_remaining) * 10) / 10, resets), monthSpan(resets));
    });
}

export function parseOpenCode(usage) {
  const u = usage?.usage ?? {};
  const month = win(u.monthly?.percent, u.monthly?.resetsAt);
  return [
    windowOf("5h", "5h", "5h", win(u.rolling?.percent, u.rolling?.resetsAt), SPAN.five_hour),
    windowOf("7d", "7d", "7d", win(u.weekly?.percent, u.weekly?.resetsAt), SPAN.seven_day),
    windowOf("month", "Month", "Mo", month, monthSpan(month?.resets)),
  ].filter(known);
}

export const PARSE = { claude: parseClaude, codex: parseCodex, copilot: parseCopilot, opencode: parseOpenCode };

const PLANS = {
  codex: {
    free: "Free", go: "Go", plus: "Plus", prolite: "Pro 100", pro: "Pro 200", promax: "Pro 500",
    team: "Business", business: "Business", enterprise: "Enterprise", ent26: "Enterprise",
    education: "Edu", edu: "Edu", edu_plus: "Edu Plus", edu_pro: "Edu Pro",
  },
  claude: {
    free: "Free", pro: "Pro", max: "Max", max_5x: "Max", max_20x: "Ultra",
    ultra: "Ultra", team: "Team", enterprise: "Enterprise",
  },
  copilot: {
    free: "Free", individual: "Pro", pro: "Pro", individual_pro: "Pro+", pro_plus: "Pro+",
    "pro+": "Pro+", business: "Business", enterprise: "Enterprise", student: "Student",
  },
  opencode: { go: "Go", go_plus: "Go Plus" },
  antigravity: {
    pro: "Pro", ultra: "Ultra", plus: "Plus", g1_pro_tier: "Pro", g1_ultra_tier: "Ultra",
    g1_plus_tier: "Plus",
  },
};

const PRODUCT = {
  codex: "ChatGPT", claude: "Claude", copilot: "GitHub Copilot",
  opencode: "OpenCode", antigravity: "Google AI",
};

export function planName(provider, raw, account = {}) {
  if (provider === "claude") {
    const type = account.organizationType;
    const seat = account.seatTier;
    raw ??= account.tier ?? type;
    if (type === "claude_enterprise") return "Claude Enterprise";
    if (type === "claude_team" || /^team_/.test(seat) || raw === "team" || raw === "default_raven") {
      if (seat === "team_tier_1" || seat === "team_premium") return "Claude Team (Premium)";
      if (seat === "team_standard") return "Claude Team (Standard)";
      return "Claude Team";
    }
  }
  if (typeof raw !== "string" || !raw.trim()) return null;
  let key = raw.trim().toLowerCase().replace(/[- ]+/g, "_");
  if (provider === "claude") {
    key = key.replace(/^(default_)?claude_/, "");
    if (key === "max" && account.tier === "default_claude_max_20x") key = "max_20x";
    if (typeof PLANS.claude[key] !== "string") {
      if (account.organizationType === "claude_pro") return "Claude Pro";
      if (account.organizationType === "claude_max") return "Claude Max";
      return null;
    }
  }
  if (provider === "copilot") key = key.replace(/^copilot_/, "");
  const tier = PLANS[provider]?.[key];
  return typeof tier === "string" ? PRODUCT[provider] + " " + tier : raw.trim();
}

// "claude-opus-5-5[1m]" or "Opus 5.5" -> "Claude Opus 5.5"; other providers keep their names.
export function modelName(session) {
  const id = String(session?.model_id ?? "").replace(/\[.*\]$/, "");
  const m = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?$/.exec(id);
  if (m) return `Claude ${cap(m[1])} ${m[2]}${m[3] ? "." + m[3] : ""}`;
  const name = session?.model || id;
  return /^(opus|sonnet|haiku|fable)\b/i.test(name) ? `Claude ${name}` : name;
}
