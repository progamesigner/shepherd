// Protocol v2 event emitter and reader: appends NDJSON log and projects shepherd.activity label.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { LABELS } from "../core/protocol.js";
import { initialActivity, normalizeEvent, reduceNormalized } from "../core/activity.js";

const MAX_LOG_LINES = 500;
const TRIM_THRESHOLD = 600;
const TRIM_CHECK_STEP = 50;
const createdDirs = new Set();

export function readStdin() {
  try { return fs.readFileSync(0, "utf8"); } catch { return ""; }
}

export function eventPaths(env = process.env, terminalId = env.HC_TERMINAL_ID) {
  const base = env.XDG_CACHE_HOME || path.join(env.HOME || os.homedir(), ".cache");
  const dir = path.join(base, "shepherd", "events");
  // HC_SCOPE is per-terminal in herdr-core; key by HC_SESSION so cross-terminal reads match.
  const key = `${env.HC_SESSION || "default"}-${terminalId || "local"}`.replace(/[^A-Za-z0-9_.-]/g, "_");
  return { dir, logFile: path.join(dir, `${key}.ndjson`), stateFile: path.join(dir, `${key}.state.json`) };
}

export function loadState(stateFile) {
  try { return JSON.parse(fs.readFileSync(stateFile, "utf8")); } catch { return initialActivity(); }
}

export function saveAtomic(filePath, content) {
  const tmp = `${filePath}.${process.pid}.${Math.random().toString(36).slice(2, 8)}`;
  fs.writeFileSync(tmp, content);
  fs.renameSync(tmp, filePath);
}

function tailSlice(raw, tail) {
  let end = raw.length;
  while (end > 0 && raw.charCodeAt(end - 1) === 10) end--;
  if (tail <= 0) return raw.slice(0, end);
  let pos = end, found = 0;
  while (pos > 0 && found < tail) {
    const nl = raw.lastIndexOf("\n", pos - 1);
    if (pos > nl + 1) found++;
    pos = nl < 0 ? 0 : nl;
  }
  return raw.slice(pos > 0 ? pos + 1 : 0, end);
}

function appendLog(dir, logFile, events, checkTrim) {
  if (!createdDirs.has(dir)) {
    fs.mkdirSync(dir, { recursive: true });
    createdDirs.add(dir);
  }
  // A single batch above TRIM_THRESHOLD replaces the rolling window directly.
  if (events.length > TRIM_THRESHOLD) {
    saveAtomic(logFile, events.slice(-MAX_LOG_LINES).map(e => JSON.stringify(e)).join("\n") + "\n");
    return;
  }
  const lines = events.map(e => JSON.stringify(e)).join("\n") + "\n";
  try {
    fs.appendFileSync(logFile, lines);
  } catch (err) {
    if (err?.code !== "ENOENT") throw err;
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(logFile, lines);
  }
  if (!checkTrim) return;
  try {
    const raw = fs.readFileSync(logFile, "utf8");
    let count = 0;
    for (let i = raw.indexOf("\n"); i >= 0; i = raw.indexOf("\n", i + 1)) count++;
    if (count > TRIM_THRESHOLD) saveAtomic(logFile, tailSlice(raw, MAX_LOG_LINES) + "\n");
  } catch {}
}

function defaultWriteLabel(terminalId, payload, env, labels) {
  if (!terminalId) return;
  try {
    if (payload) labels = [`${LABELS.activity}=${payload}`, ...labels];
    execFileSync("hc", ["label", terminalId, ...labels], { env, stdio: "ignore", timeout: 3000 });
  } catch {}
}

export function emitEvents(rawEvents, { env = process.env, terminalId = env.HC_TERMINAL_ID, labels = [], writeLabel = defaultWriteLabel } = {}) {
  const normalized = [];
  const now = Date.now();
  for (const raw of rawEvents) {
    const e = normalizeEvent(raw, now);
    if (e) normalized.push(e);
  }
  if (!normalized.length) {
    if (labels.length) writeLabel(terminalId, null, env, labels);
    return { events: [], state: null };
  }

  const { dir, logFile, stateFile } = eventPaths(env, terminalId);
  let state = loadState(stateFile);
  const prevSeq = state?.seq ?? 0;
  for (const e of normalized) state = reduceNormalized(state, e);
  const checkTrim = state.seq > TRIM_THRESHOLD
    && (prevSeq <= TRIM_THRESHOLD || Math.floor(prevSeq / TRIM_CHECK_STEP) !== Math.floor(state.seq / TRIM_CHECK_STEP));

  appendLog(dir, logFile, normalized, checkTrim);
  const serialized = JSON.stringify(state);
  saveAtomic(stateFile, serialized);
  writeLabel(terminalId, serialized, env, labels);
  return { events: normalized, state };
}

export function readEvents({ env = process.env, terminalId = env.HC_TERMINAL_ID, tail = 0 } = {}) {
  let raw;
  try { raw = fs.readFileSync(eventPaths(env, terminalId).logFile, "utf8"); } catch { return []; }
  const slice = tailSlice(raw, tail);
  if (!slice) return [];
  const out = [];
  for (const line of slice.split("\n")) {
    if (!line) continue;
    try {
      const parsed = JSON.parse(line);
      if (parsed && typeof parsed === "object") out.push(parsed);
    } catch {}
  }
  return out;
}

export async function runEmit(args, env = process.env) {
  let terminalId = env.HC_TERMINAL_ID || "";
  const rest = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--terminal" && args[i + 1]) terminalId = args[++i];
    else rest.push(args[i]);
  }

  const stdin = process.stdin.isTTY ? "" : readStdin().trim();
  const rawEvents = [];
  if (rest.length > 0) {
    let payload = {};
    const rawJson = rest[1] || stdin;
    if (rawJson) {
      try { payload = JSON.parse(rawJson); } catch {
        process.stderr.write("shepherd emit: invalid JSON payload\n");
        return 2;
      }
    }
    rawEvents.push({ ...payload, type: rest[0] });
  } else if (stdin) {
    for (const line of stdin.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try { rawEvents.push(JSON.parse(trimmed)); } catch {
        process.stderr.write("shepherd emit: invalid NDJSON line\n");
        return 2;
      }
    }
  } else {
    process.stderr.write("Usage: shepherd emit <type> [json]  (or pipe NDJSON on stdin)\n");
    return 2;
  }

  const res = emitEvents(rawEvents, { env, terminalId });
  if (!res.events.length) {
    process.stderr.write("shepherd emit: no valid events\n");
    return 2;
  }
  return 0;
}

export async function runEvent(args, env = process.env) {
  const [sub, ...rest] = args;
  if (sub === "emit") return runEmit(rest, env);
  if (sub === "list") return runEvents(rest, env);
  if (sub === "state") return runEvents([...rest, "--state"], env);
  process.stderr.write("Usage: shepherd event emit [type] [json] | list [--tail N] | state [--terminal ID]\n");
  return 2;
}

export async function runEvents(args, env = process.env) {
  let terminalId = env.HC_TERMINAL_ID || "";
  let tail = 0, stateOnly = false;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--terminal" && args[i + 1]) terminalId = args[++i];
    else if (args[i] === "--tail" && args[i + 1]) tail = Math.max(0, Number(args[++i]) || 0);
    else if (args[i] === "--state") stateOnly = true;
  }
  if (stateOnly) {
    process.stdout.write(JSON.stringify(loadState(eventPaths(env, terminalId).stateFile)) + "\n");
    return 0;
  }
  for (const e of readEvents({ env, terminalId, tail })) process.stdout.write(JSON.stringify(e) + "\n");
  return 0;
}
