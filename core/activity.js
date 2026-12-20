// Canonical protocol v2 event schema, tool normalizer, and state reducer.
// Has no host or Node imports so it works in mods, CLI, and standalone tests.

import { oneLine } from "./protocol.js";

export const ACTIVITY_VERSION = 2;

export const EVENT_TYPES = new Set([
  "session.started", "session.ended", "turn.started", "turn.completed",
  "tool.started", "tool.completed", "attention.requested", "attention.resolved",
  "artifact.touched", "check.reported",
]);

export const TOOL_KINDS = new Set(["read", "edit", "exec", "search", "web", "delegate", "other"]);

const MAX_TOUCHED = 12;
const MAX_CHECKS = 5;
const MAX_CHOICES = 6;

const TOOL_KIND_MAP = Object.create(null);
for (const [kind, names] of Object.entries({
  exec: ["bash", "shell", "run_command", "exec_command", "run_shell_command", "powershell", "terminal"],
  read: ["read", "view", "read_file", "view_file"],
  edit: [
    "edit", "edit_file", "multiedit", "str_replace", "str_replace_editor", "replace_file_content",
    "replace", "patch", "apply_patch", "write", "create", "write_file", "write_to_file", "notebookedit",
  ],
  search: ["grep", "grep_search", "rg", "glob", "find_by_name"],
  web: ["webfetch", "web_fetch", "read_url_content", "fetch", "websearch", "web_search", "search_web"],
  delegate: ["task", "agent", "invoke_subagent"],
})) for (const n of names) TOOL_KIND_MAP[n] = kind;

const TOOL_VERBS = {
  edit: "Editing", read: "Reading", exec: "Running",
  search: "Searching", web: "Fetching", delegate: "Delegating",
};

const PATH_KEYS = ["file_path", "path", "Path", "filePath", "AbsolutePath", "TargetFile", "filename", "notebook_path"];
const CMD_KEYS = ["command", "CommandLine", "cmd"];
const DESC_KEYS = ["description", "toolSummary", "intention"];
const QUERY_KEYS = ["pattern", "query", "Query", "url", "Url"];

const optStr = (v, max) => (v ? oneLine(String(v), max) : null);
const reqStr = (v, def, max) => oneLine(String(v ?? def), max) || def;

function pick(obj, keys) {
  for (let i = 0; i < keys.length; i++) {
    const v = obj[keys[i]];
    if (typeof v === "string" && v.length > 0) {
      const t = v.trim();
      if (t) return t;
    }
  }
  return null;
}

export function normalizeTool(rawName, input = {}) {
  const name = reqStr(rawName, "tool", 48);
  const kind = TOOL_KIND_MAP[name.toLowerCase()] ?? "other";
  const i = input && typeof input === "object" ? input : null;
  const path = i ? pick(i, PATH_KEYS) : null;
  const rawSummary = !i ? ""
    : kind === "exec" ? (pick(i, DESC_KEYS) || pick(i, CMD_KEYS) || "")
    : (kind === "edit" || kind === "read") ? (path || pick(i, DESC_KEYS) || "")
    : (pick(i, DESC_KEYS) || pick(i, QUERY_KEYS) || path || pick(i, CMD_KEYS) || "");
  return { name, kind, path: path ? oneLine(path, 160) : null, summary: oneLine(rawSummary, 120), isWrite: kind === "edit" };
}

function normalizeChoices(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (let idx = 0; idx < raw.length && out.length < MAX_CHOICES; idx++) {
    const item = raw[idx];
    if (typeof item === "string") {
      const label = oneLine(item, 48);
      if (label) out.push({ id: String(idx + 1), label });
    } else if (item && typeof item === "object") {
      const label = oneLine(String(item.label ?? item.text ?? ""), 48);
      if (!label) continue;
      const entry = { id: reqStr(item.id, String(idx + 1), 24), label };
      if (Array.isArray(item.keys)) {
        const keys = [];
        for (let k = 0; k < item.keys.length && keys.length < 6; k++) {
          const s = oneLine(String(item.keys[k]), 16);
          if (s) keys.push(s);
        }
        if (keys.length) entry.keys = keys;
      }
      out.push(entry);
    }
  }
  return out;
}

export function normalizeEvent(raw, now = Date.now()) {
  if (!raw || typeof raw !== "object" || !EVENT_TYPES.has(raw.type)) return null;
  const at = Number.isFinite(raw.at) ? Math.floor(raw.at) : Math.floor(now);
  const ev = { v: ACTIVITY_VERSION, type: raw.type, at };
  if (typeof raw.source === "string") {
    const src = oneLine(raw.source, 32);
    if (src) ev.source = src;
  }

  switch (raw.type) {
    case "session.started":
      ev.agent = optStr(raw.agent, 32);
      ev.caps = raw.caps && typeof raw.caps === "object" ? {
        respond_attention: reqStr(raw.caps.respond_attention, "none", 16),
        send_prompt: reqStr(raw.caps.send_prompt, "pty", 16),
        cancel_turn: reqStr(raw.caps.cancel_turn, "pty", 16),
      } : undefined;
      return ev;
    case "session.ended":
      return ev;
    case "turn.started":
      ev.prompt = optStr(raw.prompt, 120);
      return ev;
    case "turn.completed":
      ev.reason = reqStr(raw.reason, "done", 24);
      ev.summary = optStr(raw.summary, 120);
      return ev;
    case "tool.started": {
      const norm = normalizeTool(raw.name, raw.input);
      ev.id = optStr(raw.id, 48);
      ev.kind = TOOL_KINDS.has(raw.kind) ? raw.kind : norm.kind;
      ev.name = norm.name;
      ev.summary = raw.summary ? oneLine(String(raw.summary), 120) : norm.summary;
      ev.path = raw.path ? oneLine(String(raw.path), 160) : norm.path;
      return ev;
    }
    case "tool.completed":
      ev.id = optStr(raw.id, 48);
      ev.name = optStr(raw.name, 48);
      ev.ok = raw.ok !== false;
      ev.exit_code = Number.isInteger(raw.exit_code) ? raw.exit_code : null;
      ev.summary = optStr(raw.summary, 120);
      return ev;
    case "attention.requested":
      ev.id = raw.id ? oneLine(String(raw.id), 48) : `att-${at}`;
      ev.kind = reqStr(raw.kind, "permission", 24);
      ev.prompt = oneLine(String(raw.prompt ?? ""), 160);
      ev.choices = normalizeChoices(raw.choices);
      ev.risk = reqStr(raw.risk, "medium", 16);
      return ev;
    case "attention.resolved":
      ev.id = optStr(raw.id, 48);
      ev.choice = optStr(raw.choice, 32);
      return ev;
    case "artifact.touched":
      ev.kind = reqStr(raw.kind, "file", 16);
      ev.op = reqStr(raw.op, "edit", 16);
      ev.path = optStr(raw.path, 160);
      return ev;
    case "check.reported":
      ev.name = reqStr(raw.name, "check", 48);
      ev.ok = Boolean(raw.ok);
      ev.summary = optStr(raw.summary, 120);
      return ev;
    default:
      return null;
  }
}

export const initialActivity = () => ({
  v: ACTIVITY_VERSION, phase: "idle", turn: 0, tool: null, attention: null,
  last_error: null, streak: 0, touched: [], checks: [], caps: null, seq: 0, at: 0,
});

function pushTouched(list, filePath, mutate) {
  if (!filePath) return list;
  const idx = list.indexOf(filePath);
  if (mutate) {
    if (idx >= 0) list.splice(idx, 1);
    list.push(filePath);
    if (list.length > MAX_TOUCHED) list.shift();
    return list;
  }
  const next = idx >= 0 ? list.filter((_, i) => i !== idx) : list.slice(-(MAX_TOUCHED - 1));
  next.push(filePath);
  return next.length > MAX_TOUCHED ? next.slice(-MAX_TOUCHED) : next;
}

function pushCheck(list, check, mutate) {
  if (mutate) {
    list.push(check);
    if (list.length > MAX_CHECKS) list.shift();
    return list;
  }
  const next = list.slice(-(MAX_CHECKS - 1));
  next.push(check);
  return next;
}

function applyNormalized(s, e, mutate) {
  const next = mutate ? s : { ...s };
  next.seq = (s.seq ?? 0) + 1;
  next.at = e.at;
  if (!next.touched) next.touched = [];
  if (!next.checks) next.checks = [];

  switch (e.type) {
    case "session.started":
      next.phase = "idle";
      next.tool = next.attention = next.last_error = null;
      next.streak = 0;
      if (e.caps) next.caps = e.caps;
      return next;
    case "session.ended":
      next.phase = "idle";
      next.tool = next.attention = null;
      return next;
    case "turn.started":
      next.phase = "working";
      next.turn = (s.turn ?? 0) + 1;
      next.attention = next.last_error = null;
      next.streak = 0;
      return next;
    case "turn.completed":
      next.phase = e.reason === "error" ? "error" : "idle";
      next.tool = next.attention = null;
      if (e.reason === "error" && e.summary) next.last_error = { summary: e.summary, at: e.at };
      return next;
    case "tool.started":
      next.phase = "working";
      next.attention = null;
      next.tool = { id: e.id, kind: e.kind, name: e.name, summary: e.summary, path: e.path, at: e.at };
      if (e.kind === "edit" && e.path) next.touched = pushTouched(next.touched, e.path, mutate);
      return next;
    case "tool.completed":
      if (!e.id || !s.tool || s.tool.id === e.id) next.tool = null;
      if (e.ok) next.streak = 0;
      else {
        next.streak = (s.streak ?? 0) + 1;
        next.last_error = { summary: e.summary || `${e.name || "tool"} failed`, at: e.at };
      }
      return next;
    case "attention.requested":
      next.phase = "blocked";
      next.attention = { id: e.id, kind: e.kind, prompt: e.prompt, choices: e.choices, risk: e.risk, at: e.at };
      return next;
    case "attention.resolved":
      if (!e.id || !s.attention || s.attention.id === e.id) {
        next.attention = null;
        if (s.phase === "blocked") next.phase = "working";
      }
      return next;
    case "artifact.touched":
      if (e.kind === "file" && e.path) next.touched = pushTouched(next.touched, e.path, mutate);
      return next;
    case "check.reported":
      next.checks = pushCheck(next.checks, { name: e.name, ok: e.ok, summary: e.summary, at: e.at }, mutate);
      if (e.ok) next.streak = 0;
      else {
        next.streak = (s.streak ?? 0) + 1;
        next.last_error = { summary: e.summary || `${e.name} failed`, at: e.at };
      }
      return next;
    default:
      return next;
  }
}

const baseState = prev => (prev && prev.v === ACTIVITY_VERSION ? prev : initialActivity());

export function reduceNormalized(prev, event) {
  const s = baseState(prev);
  return event ? applyNormalized(s, event, false) : s;
}

export function reduceActivity(prev, rawEvent) {
  const s = baseState(prev);
  const e = normalizeEvent(rawEvent, rawEvent?.at ?? Date.now());
  return e ? applyNormalized(s, e, false) : s;
}

export function reduceAll(events, initial = initialActivity()) {
  const b = baseState(initial);
  const state = { ...b, touched: [...(b.touched ?? [])], checks: [...(b.checks ?? [])] };
  for (const raw of events) {
    const e = normalizeEvent(raw, raw?.at ?? Date.now());
    if (e) applyNormalized(state, e, true);
  }
  return state;
}

// One-line semantic label for Shepherd sidebar and Raven's Rest tooltips.
export function summarizeActivity(state) {
  if (!state || state.v !== ACTIVITY_VERSION) return null;
  if (state.phase === "blocked" && state.attention) return `Blocked: ${state.attention.prompt || state.attention.kind}`;
  if (state.phase === "error" && state.last_error) return `Error: ${state.last_error.summary}`;
  if (state.phase === "working" && state.tool) {
    const verb = TOOL_VERBS[state.tool.kind] ?? state.tool.name;
    return state.tool.summary ? `${verb} ${state.tool.summary}` : verb;
  }
  return state.phase;
}

// Passive evidence extraction for Maestro task completion without manual agent reporting.
export function extractEvidence(events) {
  const files = new Set();
  const checks = [];
  let turns = 0, toolCount = 0, failedChecks = 0;
  for (const raw of events) {
    const t = raw?.type;
    if (t === "turn.started") { turns++; continue; }
    if (t !== "tool.started" && t !== "artifact.touched" && t !== "check.reported") continue;
    const e = normalizeEvent(raw, raw.at);
    if (!e) continue;
    if (t === "tool.started") {
      toolCount++;
      if (e.kind === "edit" && e.path) files.add(e.path);
    } else if (t === "artifact.touched") {
      if (e.kind === "file" && e.path) files.add(e.path);
    } else {
      checks.push({ name: e.name, ok: e.ok, summary: e.summary, at: e.at });
      if (!e.ok) failedChecks++;
    }
  }
  return { turns, toolCount, files: [...files], checks, failedChecks };
}

// Real-time lease check for Maestro: returns paths touched outside the granted lease set.
export function detectLeaseConflict(state, leasedPaths) {
  if (!state || !Array.isArray(leasedPaths)) return [];
  const allowed = new Set(leasedPaths);
  const out = [];
  for (const p of state.touched ?? []) if (!allowed.has(p)) out.push(p);
  if (state.tool?.kind === "edit" && state.tool.path && !allowed.has(state.tool.path) && !out.includes(state.tool.path)) {
    out.push(state.tool.path);
  }
  return out;
}

// Resolves a semantic choice against pending attention choices into choice id and PTY keys.
export function resolveChoice(attention, rawChoice) {
  const input = oneLine(String(rawChoice ?? ""), 48);
  if (!input) return null;
  const choices = Array.isArray(attention?.choices) ? attention.choices : [];
  const lower = input.toLowerCase();
  const idx = choices.findIndex((c, i) =>
    c.id.toLowerCase() === lower || c.label.toLowerCase() === lower || String(i + 1) === input,
  );
  if (idx >= 0) {
    const chosen = choices[idx];
    return { id: chosen.id, label: chosen.label, keys: chosen.keys ?? [String(idx + 1)] };
  }
  return { id: input, label: input, keys: [input] };
}
