// Read completed transcript records on harness hooks, independent of terminal rendering.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { LABELS } from "../core/protocol.js";
import { eventPaths, saveAtomic } from "./emit.mjs";

const fastTier = tier => tier === "fast" || tier === "priority";
const MIB = 1024 * 1024;
const count = n => Number.isSafeInteger(n) && n >= 0 ? n : null;
const text = v => typeof v === "string" && v.length <= 256 && v ? v : null;
const timestamp = v => {
  const n = typeof v === "number" ? v : typeof v === "string" ? Date.parse(v) : NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
};
const ratio = (read, input) => count(read) !== null && input > 0 && read <= input
  ? Math.floor(100 * read / input) : null;

function select(s, model, effort) {
  if (text(model)) {
    if (s.model && model !== s.model) {
      s.effort = s.tokens = s.size = s.cache = s.ctx_at = null;
      s.fast = s.thinking = false;
    }
    s.model = model;
  }
  if (text(effort)) s.effort = effort;
}

function record(s, source, row) {
  if (source === "codex") {
    const p = row.payload;
    if (row.type === "turn_context") {
      select(s, p?.model, p?.effort);
      s.fast = fastTier(p?.service_tier);
    }
    if (row.type !== "event_msg" || p?.type !== "token_count" || !p.info) return;
    const { last_token_usage: last, total_token_usage: total, model_context_window: size } = p.info;
    s.thinking = count(last?.reasoning_output_tokens) > 0;
    s.tokens = count(last?.total_tokens);
    s.ctx_at = timestamp(row.timestamp);
    s.size = count(size);
    s.cache = ratio(total?.cached_input_tokens, count(total?.input_tokens));
  } else if (source === "claude") {
    if (row.type === "system" && row.subtype === "compact_boundary") {
      s.tokens = s.cache = s.ctx_at = null;
      s.fast = s.thinking = false;
      return;
    }
    const m = row.message, u = m?.usage;
    if (row.type !== "assistant" || row.isSidechain || !u || m.model === "<synthetic>") return;
    select(s, m.model, row.effort);
    s.fast = u.speed === "fast";
    s.thinking = count(u.output_tokens_details?.thinking_tokens) > 0 ||
      (Array.isArray(m.content) && m.content.some(b => b?.type === "thinking" || b?.type === "redacted_thinking"));
    const inputs = [u.input_tokens, u.cache_read_input_tokens ?? 0, u.cache_creation_input_tokens ?? 0];
    s.tokens = inputs.every(n => count(n) !== null) ? inputs.reduce((a, b) => a + b) : null;
    s.ctx_at = timestamp(row.timestamp);
    s.cache = ratio(u.cache_read_input_tokens, s.tokens);
  } else if (source === "copilot") {
    if (row.agentId || row.parentAgentId) return;
    const d = row.data;
    if (row.type === "session.model_change") select(s, d?.newModel, d?.reasoningEffort);
    if (row.type !== "session.usage_record" || !d?.usage) return;
    const u = d.usage;
    select(s, u.model, u.reasoningEffort);
    s.thinking = count(u.reasoningTokens) > 0;
    s.tokens = count(u.inputTokens);
    s.ctx_at = timestamp(row.timestamp);
    s.size = count(u.maxPromptTokens);
    s.cache = ratio(u.cacheReadTokens, s.tokens);
  } else if (source === "antigravity" && row.type === "PLANNER_RESPONSE") {
    select(s, row.model, row.effort);
    s.thinking = typeof row.thinking === "string" && row.thinking.length > 0;
    const input = count(row.input_tokens), read = count(row.cache_read_tokens);
    s.tokens = input !== null && read !== null ? input + read : null;
    s.ctx_at = timestamp(row.created_at);
    s.cache = ratio(read, s.tokens);
  }
}

function readSession(file, source, key, stateFile) {
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK);
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile()) return {};
    const { size, ino, dev, mtimeMs } = stat;
    const limit = source === "codex" ? 4 * MIB : MIB;
    const id = JSON.stringify([source, key, file, dev, ino]);
    let prev;
    try { prev = JSON.parse(fs.readFileSync(stateFile, "utf8")); } catch {}
    const resume = prev?.id === id && prev.session && typeof prev.session === "object" && count(prev.offset) !== null &&
      prev.offset <= size && size - prev.offset <= limit && (prev.offset !== size || prev.mtimeMs === mtimeMs);
    const s = resume ? prev.session : {};
    const start = resume ? prev.offset : Math.max(0, size - limit);
    if (start === size && resume) return s;
    const buffer = Buffer.allocUnsafe(size - start);
    const buf = buffer.subarray(0, fs.readSync(fd, buffer, 0, buffer.length, start));
    // Skip a cut first record and retry an unfinished final record on the next hook.
    let pos = !resume && start ? buf.indexOf(10) + 1 : 0;
    for (;;) {
      const end = buf.indexOf(10, pos);
      if (end < 0) break;
      const line = buf.subarray(pos, end);
      if (source !== "codex" || line.includes('"token_count"') || line.includes('"turn_context"')) {
        try { record(s, source, JSON.parse(line.toString("utf8"))); } catch {}
      }
      pos = end + 1;
    }
    try { saveAtomic(stateFile, JSON.stringify({ id, mtimeMs, offset: start + pos, session: s })); } catch {}
    return s;
  } finally {
    fs.closeSync(fd);
  }
}

function contextPercent(source, tokens, size) {
  if (tokens == null || !size) return null;
  // Codex subtracts its fixed prompt budget before rounding the remaining percentage.
  if (source === "codex") {
    if (size <= 12000) return null;
    return 100 - Math.round(100 * Math.max(0, size - Math.max(tokens, 12000)) / (size - 12000));
  }
  return Math.min(100, Math.floor(100 * tokens / size));
}

export function hookLabels(source, event, data, env) {
  if (source === "opencode") {
    if (event !== "session.updated") return [];
    const step = data?.session;
    if (step === null) return [`${LABELS.session}=`];
    if (!text(step?.model_id)) return [];
    const tokens = count(step.tokens), size = count(step.size), cache = count(step.cache);
    const session = {
      v: 1, model: text(step.model) ?? step.model_id, model_id: step.model_id, effort: text(step.effort),
      fast: step.fast === true, thinking: step.thinking === true,
      tokens, size, ctx: contextPercent(source, tokens, size), ctx_at: timestamp(step.ctx_at), cache: cache <= 100 ? cache : null,
    };
    return [`${LABELS.session}=${JSON.stringify(session)}`];
  }
  if (!data || data.agent_id || data.agentId ||
      (data.rootConversationId && data.rootConversationId !== data.conversationId)) return [];
  if (event === "SessionEnd") return [`${LABELS.session}=`];
  const key = data.session_id ?? data.sessionId ?? data.conversationId;
  let file = data.transcript_path ?? data.transcriptPath;
  if (source === "copilot") {
    const home = env.COPILOT_HOME || path.join(env.HOME || os.homedir(), ".copilot");
    file = text(key) && /^[\w-]+$/.test(key) ? path.join(home, "session-state", key, "events.jsonl") : null;
  }
  let s = {};
  if (typeof file === "string" && path.isAbsolute(file) && file.endsWith(".jsonl")) {
    try {
      const { dir, stateFile } = eventPaths(env);
      fs.mkdirSync(dir, { recursive: true });
      s = readSession(file, source, key, stateFile + ".cursor");
    } catch {}
  }
  select(s, data.model?.id ?? data.model?.display_name ?? data.model ?? data.modelName, data.effort?.level);
  const tier = data.service_tier ?? data.model?.service_tier;
  const fast = tier != null ? fastTier(tier) : s.fast === true;
  const size = count(data.context_window?.context_window_size) || s.size || null;
  if (!s.model && s.tokens == null) {
    return event === "SessionStart" ? [`${LABELS.session}=`] : [];
  }
  const compact = count(data.context_window?.compact_at);
  const suffix = source === "antigravity" && s.model?.match(/^(.+)-(low|medium|high|xhigh|max)$/);
  const session = {
    v: 1, model: suffix?.[1] ?? s.model ?? null, model_id: s.model ?? null,
    effort: s.effort ?? suffix?.[2] ?? null,
    fast: typeof data.fast_mode === "boolean" ? data.fast_mode : fast,
    thinking: typeof data.thinking?.enabled === "boolean" ? data.thinking.enabled : s.thinking === true,
    ...(compact && compact <= size ? { compact_at: compact } : {}),
    tokens: s.tokens ?? null, size, ctx: contextPercent(source, s.tokens, size), ctx_at: s.ctx_at ?? null, cache: s.cache ?? null,
  };
  return [`${LABELS.session}=${JSON.stringify(session)}`];
}
