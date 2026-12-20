// Action control channel (`shepherd act`): executes structured respond, prompt, and cancel
// actions against a terminal via hc, with stale-attention guards and event-stream updates.

import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { LABELS, activity, oneLine } from "../core/protocol.js";
import { resolveChoice } from "../core/activity.js";
import { emitEvents, eventPaths, readStdin } from "./emit.mjs";

const USAGE = `Usage: shepherd act <terminal> respond <choice> [--id <request_id>] [--keys <k1,k2>]
       shepherd act <terminal> prompt <text|->
       shepherd act <terminal> cancel
       shepherd act <terminal> handoff <title>
`;

const runHc = (args, env) => execFileSync("hc", args, {
  env,
  encoding: "utf8",
  stdio: ["ignore", "pipe", "pipe"],
  timeout: 5000,
});

function readTerminalActivity(terminal, env) {
  // Prefer hc get so remote machine/tXXX addresses resolve directly through herdr-core.
  try {
    const parsed = activity(JSON.parse(runHc(["get", terminal], env)));
    if (parsed) return parsed;
  } catch {}
  if (!terminal.includes("/")) {
    try { return JSON.parse(fs.readFileSync(eventPaths(env, terminal).stateFile, "utf8")); } catch {}
  }
  return null;
}

const out = obj => process.stdout.write(JSON.stringify(obj) + "\n");
const fail = (code, error, extra = {}) => { out({ ok: false, error, ...extra }); return code; };

export async function runAct(args, env = process.env) {
  const [terminal, action, ...rest] = args;
  if (!terminal || !action || terminal === "-h" || terminal === "--help") {
    process.stderr.write(USAGE);
    return terminal === "-h" || terminal === "--help" ? 0 : 2;
  }

  if (action === "respond") {
    let choiceArg = null;
    let expectedId = null;
    let explicitKeys = null;
    for (let i = 0; i < rest.length; i++) {
      if (rest[i] === "--id" && rest[i + 1]) expectedId = rest[++i];
      else if (rest[i] === "--keys" && rest[i + 1]) explicitKeys = rest[++i].split(",").map(k => k.trim()).filter(Boolean);
      else if (!choiceArg) choiceArg = rest[i];
    }
    if (!choiceArg) { process.stderr.write(USAGE); return 2; }

    const state = readTerminalActivity(terminal, env);
    if (expectedId) {
      const currentId = state?.attention?.id ?? null;
      if (!currentId || currentId !== expectedId) {
        return fail(10, "stale_attention", { terminal, expected: expectedId, current: currentId });
      }
    }

    const resolved = resolveChoice(state?.attention, choiceArg);
    const keys = explicitKeys?.length ? explicitKeys : resolved?.keys;
    if (!keys?.length) return fail(2, "invalid_choice", { terminal });

    try {
      runHc(["keys", terminal, ...keys], env);
    } catch (err) {
      return fail(1, "hc_keys_failed", { terminal, detail: String(err?.message ?? err) });
    }

    const resolvedId = expectedId ?? state?.attention?.id ?? null;
    if (!terminal.includes("/")) {
      emitEvents([{ type: "attention.resolved", source: "act", id: resolvedId, choice: resolved.id }], { env, terminalId: terminal });
    }
    out({ ok: true, action: "respond", terminal, id: resolvedId, choice: resolved.id, keys, transport: "hc.keys" });
    return 0;
  }

  if (action === "prompt") {
    let text = rest.join(" ");
    if (text === "-") text = readStdin();
    if (!text.trim()) { process.stderr.write(USAGE); return 2; }
    try {
      runHc(["send", terminal, text], env);
    } catch (err) {
      return fail(1, "hc_send_failed", { terminal, detail: String(err?.message ?? err) });
    }
    out({ ok: true, action: "prompt", terminal, transport: "hc.send" });
    return 0;
  }

  if (action === "cancel") {
    try {
      runHc(["interrupt", terminal], env);
    } catch (err) {
      return fail(1, "hc_interrupt_failed", { terminal, detail: String(err?.message ?? err) });
    }
    if (!terminal.includes("/")) {
      emitEvents([{ type: "turn.completed", source: "act", reason: "cancelled" }], { env, terminalId: terminal });
    }
    out({ ok: true, action: "cancel", terminal, transport: "hc.interrupt" });
    return 0;
  }

  if (action === "handoff") {
    const from = env.HC_TERMINAL_ID;
    const title = oneLine(rest.join(" "), 120);
    if (!from || !title || terminal === from) {
      process.stderr.write(USAGE);
      return 2;
    }
    const receipt = JSON.stringify({ from, title, at: Date.now() });
    try {
      runHc(["label", terminal, `${LABELS.handoff}=${receipt}`], env);
    } catch (err) {
      return fail(1, "hc_label_failed", { terminal, detail: String(err?.message ?? err) });
    }
    if (!terminal.includes("/")) {
      emitEvents([{ type: "attention.requested", source: "act", kind: "handoff", prompt: title }], { env, terminalId: terminal });
    }
    out({ ok: true, action: "handoff", terminal, from, title, transport: "hc.label" });
    return 0;
  }

  process.stderr.write(USAGE);
  return 2;
}
