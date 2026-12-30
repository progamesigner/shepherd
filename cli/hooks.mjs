// Tier-1 harness hook adapters translating Claude, Antigravity, Codex, and OpenCode
// native hook payloads into canonical protocol v2 events.

import { hookLabels } from "./hook-session.mjs";
import { emitEvents, readStdin } from "./emit.mjs";

const DEFAULT_CAPS = { respond_attention: "pty_keys", send_prompt: "pty", cancel_turn: "pty" };
const CLAUDE_CHOICES = [{ id: "allow", label: "Allow" }, { id: "deny", label: "Deny" }];
const OPENCODE_CHOICES = [
  { id: "once", label: "Allow once" },
  { id: "always", label: "Always" },
  { id: "reject", label: "Reject" },
];

const sessionStarted = (source, agent = source) => [{ type: "session.started", source, agent, caps: DEFAULT_CAPS }];

export function translateStandardHook(source, event, data = {}, opts = {}) {
  const id = data.tool_use_id ?? data.call_id ?? data.toolUseId ?? null;
  const name = data.tool_name ?? data.toolName ?? null;
  const exitCode = Number.isInteger(data.exit_code) ? data.exit_code : null;

  switch (event) {
    case "SessionStart":
      return sessionStarted(source);
    case "SessionEnd":
      return [{ type: "session.ended", source }];
    case "UserPromptSubmit":
      return [{ type: "turn.started", source, prompt: data.prompt ?? data.input ?? null }];
    case "PreToolUse":
      return [{ type: "tool.started", source, id, name: name ?? "tool", input: data.tool_input ?? data.toolArgs ?? {} }];
    case "PostToolUse":
      return [opts.checkError
        ? { type: "tool.completed", source, id, name, ok: data.ok !== false && !data.error, exit_code: exitCode, summary: data.error ?? null }
        : { type: "tool.completed", source, id, name, ok: true }];
    case "PostToolUseFailure":
    case "postToolUseFailure": {
      const ev = { type: "tool.completed", source, id, name, ok: false, summary: data.error ?? data.message ?? null };
      if (opts.checkError) ev.exit_code = exitCode;
      return [ev];
    }
    case "PermissionRequest":
    case "permissionRequest": {
      const ev = {
        type: "attention.requested",
        source,
        kind: "permission",
        prompt: data.message ?? name ?? "Permission requested",
        choices: data.choices ?? opts.defaultChoices ?? [],
      };
      if (!opts.omitPermId && id) ev.id = id;
      if (opts.includeRisk) ev.risk = data.risk ?? "medium";
      return [ev];
    }
    case "Notification": {
      const kind = String(data.notification_type || data.notificationType || "");
      if (kind !== "permission_prompt" && !kind.startsWith("elicitation")) return [];
      return [{
        type: "attention.requested",
        source,
        kind: kind === "permission_prompt" ? "permission" : "question",
        prompt: data.message ?? data.title ?? kind,
        choices: data.choices ?? [],
      }];
    }
    case "Stop":
      if (opts.checkError) {
        return [{ type: "turn.completed", source, reason: data.error ? "error" : "done", summary: data.error ?? null }];
      }
      return [{ type: "turn.completed", source, reason: opts.simpleStop ? "done" : (data.stop_reason ?? "done") }];
    default:
      return [];
  }
}

export function translateClaudeHook(event, data = {}) {
  return translateStandardHook("claude", event, data, { defaultChoices: CLAUDE_CHOICES, includeRisk: true });
}

export function translateCodexHook(event, data = {}) {
  if (event === "notify" || data.type === "agent-turn-complete") {
    return [{
      type: "turn.completed",
      source: "codex",
      reason: data.error ? "error" : "done",
      summary: data["last-assistant-message"] ?? data.summary ?? data.error ?? null,
    }];
  }
  return translateStandardHook("codex", event, data, { checkError: true });
}

export function translateAntigravityHook(event, data = {}) {
  const source = "antigravity";
  const call = data.toolCall ?? {};
  switch (event) {
    case "SessionStart":
      return sessionStarted(source);
    case "PreInvocation":
      // PreInvocation runs before every model call; only invocation 0 starts a turn.
      if (typeof data.invocationNum === "number" && data.invocationNum > 0) return [];
      return [{ type: "turn.started", source, prompt: data.lastUserInput ?? null }];
    case "PreToolUse":
      return [{ type: "tool.started", source, id: call.id ?? null, name: call.name ?? "tool", input: call.args ?? {} }];
    case "PostToolUse":
      return [{ type: "tool.completed", source, id: call.id ?? null, name: call.name ?? null, ok: !data.error, summary: data.error || null }];
    case "Stop": {
      const term = String(data.terminationReason || "");
      const reason = term === "ERROR" ? "error" : term === "USER_CANCELED" ? "cancelled" : "done";
      return [{ type: "turn.completed", source, reason, summary: data.error || null }];
    }
    default:
      return [];
  }
}

export function translateOpenCodeHook(event, data = {}) {
  const source = "opencode";
  switch (event) {
    case "session.updated":
      return Array.isArray(data?.events) ? data.events.map(e => ({ ...e, source })) : [];
    case "session.created":
    case "SessionStart":
      return sessionStarted(source);
    case "session.deleted":
    case "SessionEnd":
      return [{ type: "session.ended", source }];
    case "session.busy":
    case "UserPromptSubmit":
      return [{ type: "turn.started", source, prompt: data.prompt ?? null }];
    case "session.idle":
    case "Stop":
      return [{ type: "turn.completed", source, reason: "done" }];
    case "session.error":
      return [{ type: "turn.completed", source, reason: "error", summary: data.error?.message ?? data.error ?? null }];
    case "tool.execute.before":
    case "PreToolUse":
      return [{ type: "tool.started", source, id: data.callID ?? data.id ?? null, name: data.tool ?? data.name ?? "tool", input: data.args ?? data.input ?? {} }];
    case "tool.execute.after":
    case "PostToolUse":
      return [{ type: "tool.completed", source, id: data.callID ?? data.id ?? null, name: data.tool ?? data.name ?? null, ok: !data.error, summary: data.error ?? data.title ?? null }];
    case "permission.asked":
    case "PermissionRequest":
      return [{
        type: "attention.requested",
        source,
        id: data.id ?? undefined,
        kind: "permission",
        prompt: data.title ?? data.message ?? data.permission ?? "Permission requested",
        choices: data.choices ?? OPENCODE_CHOICES,
      }];
    case "permission.replied":
      return [{ type: "attention.resolved", source, id: data.id ?? null, choice: data.reply ?? data.choice ?? null }];
    default:
      return [];
  }
}

const TRANSLATORS = {
  claude: translateClaudeHook,
  antigravity: translateAntigravityHook,
  codex: translateCodexHook,
  opencode: translateOpenCodeHook,
};

export async function runHarnessHook(harness, args, env = process.env) {
  const translate = TRANSLATORS[harness];
  const event = args[0];
  let data = {};
  const raw = !process.stdin.isTTY ? readStdin().trim() : (args[1] || "");
  if (raw) {
    try { data = JSON.parse(raw); } catch {}
  }

  if (translate && event && env.HC_TERMINAL_ID) {
    const events = translate(event, data);
    if (events.length || (harness === "opencode" && event === "session.updated")) emitEvents(events, { env, labels: hookLabels(harness, event, data, env) });
  }

  // Antigravity parses hook stdout strictly as protojson; always emit empty object.
  if (harness === "antigravity") process.stdout.write("{}\n");
  return 0;
}
