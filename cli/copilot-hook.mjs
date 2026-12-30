// Copilot CLI hook: emits canonical v2 activity events and OSC 7501 status for herdr-core.

import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { emitEvents, readStdin } from "./emit.mjs";
import { hookLabels } from "./hook-session.mjs";
import { translateStandardHook } from "./hooks.mjs";

const OSC_BY_TYPE = {
  "session.started": "idle",
  "turn.completed": "idle",
  "turn.started": "working",
  "tool.started": "working",
  "tool.completed": "working",
  "attention.requested": "blocked",
  "session.ended": "clear",
};

function findTty() {
  try {
    fs.closeSync(fs.openSync("/dev/tty", "w"));
    return "/dev/tty";
  } catch {}
  try {
    let t = execFileSync("ps", ["-o", "tty=", "-p", String(process.ppid)], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    if (!t || t === "?" || t === "??") return null;
    if (!t.startsWith("/dev/")) t = `/dev/${t}`;
    fs.closeSync(fs.openSync(t, "w"));
    return t;
  } catch {
    return null;
  }
}

function writeOscStatus(state, tty) {
  const record = state === "clear" ? "state=clear"
    : state === "blocked" ? "state=blocked:app=copilot:kind=permission"
    : `state=${state}:app=copilot`;
  try { fs.writeFileSync(tty, `\x1b]7501;${record}\x1b\\`); } catch {}
}

const COPILOT_EVENT_ALIAS = {
  sessionStart: "SessionStart",
  sessionEnd: "SessionEnd",
  userPromptSubmitted: "UserPromptSubmit",
  preToolUse: "PreToolUse",
  postToolUse: "PostToolUse",
  agentStop: "Stop",
  errorOccurred: "postToolUseFailure",
};

export function translateCopilotHook(event, data = {}) {
  return translateStandardHook("copilot", COPILOT_EVENT_ALIAS[event] ?? event, data, { omitPermId: true, simpleStop: true });
}

export async function runCopilotHook(args, env = process.env) {
  const payload = readStdin();
  const terminalId = env.HC_TERMINAL_ID;
  if (!terminalId) return 0;

  let data = {};
  try { if (payload.trim()) data = JSON.parse(payload); } catch {}

  const v2 = translateCopilotHook(args[0], data);
  if (!v2.length) return 0;

  emitEvents(v2, { env, labels: hookLabels("copilot", COPILOT_EVENT_ALIAS[args[0]] ?? args[0], data, env) });
  const osc = OSC_BY_TYPE[v2[0].type];
  if (osc) {
    const tty = findTty();
    if (tty) writeOscStatus(osc, tty);
  }
  return 0;
}
