// In-process JSONL transcript parser and incremental byte-range reader for local sessions.
// Matches reader.js jq schemas for claude, codex, copilot, and agy without spawning subprocesses.

import { Buffer } from "buffer";

const SYS_REMINDER = /<system-reminder>[\s\S]*?<\/system-reminder>/g;
const PASTED = /<\/?pasted_content[^>]*>/g;
const HC_TAG = /<hc from="[^"]*">([\s\S]*?)<\/hc>/g;
const CMD_NAME = /<command-name>([^<]*)<\/command-name>/g;
const CMD_BODY = /<command-(?:message|args)>[\s\S]*?<\/command-(?:message|args)>/g;
const USER_REQ = /<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/;
const HAS_NON_WS = /\S/;

const clip = (v, n) => (typeof v === "string" && v.length > n ? v.slice(0, n) + "…" : v);

function tidy(s) {
  if (typeof s !== "string" || !s) return "";
  if (s.includes("<")) {
    s = s.replace(SYS_REMINDER, "").replace(PASTED, "").replace(HC_TAG, "$1")
      .replace(CMD_NAME, "$1").replace(CMD_BODY, "");
  }
  return s.trim();
}

function extractText(v) {
  if (typeof v === "string") return v;
  if (Array.isArray(v)) {
    const out = [];
    for (let i = 0; i < v.length; i++) {
      const x = v[i];
      if (x && (x.type === "text" || x.type === "Text" || x.type === "input_text") && typeof x.text === "string") {
        out.push(x.text);
      }
    }
    return out.join("\n");
  }
  return v == null ? "" : JSON.stringify(v);
}

function extractImages(v) {
  if (!Array.isArray(v)) return [];
  const out = [];
  for (let i = 0; i < v.length; i++) {
    const x = v[i];
    if (x?.type === "image" && x.source?.type === "base64" && typeof x.source.data === "string" && x.source.data.length < 6000000) {
      out.push({ data: x.source.data, media: x.source.media_type });
    }
  }
  return out;
}

function cutInput(v) {
  if (v && typeof v === "object" && !Array.isArray(v)) {
    const out = {};
    for (const [k, x] of Object.entries(v)) {
      if (typeof x === "string") out[k] = clip(x, 6000);
      else if (x !== null && typeof x === "object") out[k] = clip(JSON.stringify(x), 1500);
      else out[k] = x;
    }
    return out;
  }
  return { value: clip(String(v ?? ""), 1500) };
}

const pct = (a, b) => (b > 0 ? Math.floor(((a || 0) * 100) / b) : null);

function shownClaude(t) {
  return !t.startsWith("<local-command") && !t.startsWith("Caveat:") && !t.startsWith("<task-notification");
}

function parseClaude(obj, items) {
  if (obj.isSidechain === true || obj.isMeta === true) return;
  const ts = obj.timestamp, u = obj.uuid;
  if (obj.type === "permission-mode") {
    items.push({ k: "mode", mode: obj.permissionMode });
    return;
  }
  if (obj.type === "user") {
    const c = obj.message?.content;
    if (typeof c === "string") {
      const t = tidy(c);
      if (t && shownClaude(t)) items.push({ k: "user", id: u, ts, text: clip(t, 8000), images: [] });
    } else if (Array.isArray(c)) {
      const texts = [];
      for (let i = 0; i < c.length; i++) {
        const part = c[i];
        if (!part) continue;
        if (part.type === "tool_result") {
          items.push({
            k: "result", id: `${u}-${i}`, of: part.tool_use_id, err: part.is_error === true,
            text: clip(extractText(part.content), 4000), images: extractImages(part.content),
          });
        } else if (part.type === "text" && typeof part.text === "string") {
          texts.push(part.text);
        }
      }
      const t = tidy(texts.join("\n"));
      const im = extractImages(c);
      if ((t && shownClaude(t)) || im.length > 0) {
        items.push({ k: "user", id: u, ts, text: clip(t, 8000), images: im });
      }
    }
    return;
  }
  if (obj.type === "assistant") {
    const content = obj.message?.content;
    if (!Array.isArray(content)) return;
    for (let i = 0; i < content.length; i++) {
      const part = content[i];
      if (!part) continue;
      if (part.type === "text" && typeof part.text === "string" && HAS_NON_WS.test(part.text)) {
        items.push({ k: "assistant", id: `${u}-${i}`, ts, text: clip(part.text, 20000) });
      } else if (part.type === "tool_use") {
        items.push({ k: "tool", id: part.id, ts, name: part.name, input: cutInput(part.input ?? {}) });
      }
    }
  }
}

function parseCodex(obj, items) {
  if (obj.type !== "event_msg" || !obj.payload) return;
  const ts = obj.timestamp, p = obj.payload;
  if (p.type === "item_completed" && p.item) {
    const it = p.item;
    if (it.type === "UserMessage") {
      const t = tidy(Array.isArray(it.content) ? it.content.filter(x => x?.type === "text").map(x => x.text ?? "").join("\n") : "");
      if (t && !t.startsWith("<environment_context>")) items.push({ k: "user", id: it.id, ts, text: clip(t, 8000), images: [] });
    } else if (it.type === "AgentMessage") {
      const t = Array.isArray(it.content) ? it.content.map(x => x?.text ?? "").join("") : "";
      if (HAS_NON_WS.test(t)) items.push({ k: "assistant", id: it.id, ts, text: clip(t, 20000) });
    } else if (it.type === "CommandExecution") {
      const cmd = it.parsed_cmd?.[0]?.cmd ?? (Array.isArray(it.command) ? it.command[it.command.length - 1] : String(it.command ?? ""));
      items.push(
        { k: "tool", id: it.id, ts, name: "Bash", input: { command: clip(String(cmd ?? ""), 6000) } },
        { k: "result", id: `${it.id}-r`, of: it.id, err: (it.exit_code ?? 0) !== 0, text: clip(it.aggregated_output ?? "", 4000), images: [] },
      );
    } else if (it.type === "FileChange") {
      const ch = Object.entries(it.changes ?? {});
      const diff = clip(ch.map(([k, v]) => `*** ${v?.type ?? "update"} ${k}\n${clip(v?.unified_diff ?? v?.content ?? "", 3000)}`).join("\n"), 8000);
      items.push(
        { k: "tool", id: it.id, ts, name: "Patch", input: { file_path: ch[0]?.[0] ?? "", files: ch.length, diff } },
        { k: "result", id: `${it.id}-r`, of: it.id, err: it.status === "failed", text: clip(it.stderr ?? "", 2000), images: [] },
      );
    } else if (it.type === "McpToolCall") {
      items.push(
        { k: "tool", id: it.id, ts, name: `mcp__${it.server}__${it.tool}`, input: cutInput(it.arguments ?? {}) },
        { k: "result", id: `${it.id}-r`, of: it.id, err: it.result?.isError === true || it.status === "failed", text: clip(extractText(it.result?.content ?? it.error ?? ""), 4000), images: [] },
      );
    } else if (it.type === "Extension") {
      const res = Array.isArray(it.results) ? it.results.map(r => `- [${r?.title ?? r?.url}](${r?.url})`).join("\n") : "";
      items.push(
        { k: "tool", id: it.id, ts, name: "WebSearch", input: { query: it.query ?? "" } },
        { k: "result", id: `${it.id}-r`, of: it.id, err: false, text: clip(res, 3000), images: [] },
      );
    }
  } else if (p.type === "thread_settings_applied" && p.thread_settings) {
    items.push({ k: "settings", model: p.thread_settings.model, effort: p.thread_settings.reasoning_effort, mode: p.thread_settings.approval_policy });
  } else if (p.type === "token_count" && p.info != null) {
    const last = p.info.last_token_usage ?? {};
    const total = p.info.total_token_usage ?? {}, size = p.info.model_context_window;
    const ctx = Number.isSafeInteger(last.total_tokens) && last.total_tokens >= 0 && size > 12000
      ? 100 - Math.round(100 * Math.max(0, size - Math.max(last.total_tokens, 12000)) / (size - 12000)) : null;
    const cache = Number.isSafeInteger(total.cached_input_tokens) && total.cached_input_tokens >= 0 &&
      total.input_tokens > 0 && total.cached_input_tokens <= total.input_tokens ? pct(total.cached_input_tokens, total.input_tokens) : null;
    items.push({ k: "usage", ctx, cache, ts: ts ?? null });
  } else if (p.type === "task_complete" && p.error != null) {
    const errText = typeof p.error === "object" ? (p.error.message ?? JSON.stringify(p.error)) : String(p.error);
    items.push({ k: "note", id: `${ts}-err`, text: clip(errText, 600) });
  }
}

function parseCopilot(obj, items) {
  const t = obj.type, d = obj.data ?? {}, ts = obj.timestamp;
  if (t === "user.message") {
    const x = tidy(d.content ?? "");
    if (x) items.push({ k: "user", id: obj.id ?? d.messageId, ts, text: clip(x, 8000), images: [] });
  } else if (t === "assistant.message") {
    if (typeof d.content === "string" && HAS_NON_WS.test(d.content)) {
      items.push({ k: "assistant", id: d.messageId, ts, text: clip(d.content, 20000) });
    }
    if (Array.isArray(d.toolRequests)) {
      for (const req of d.toolRequests) {
        if (req.name === "task_complete") {
          const sum = req.arguments?.summary ?? "";
          if (typeof sum === "string" && HAS_NON_WS.test(sum)) {
            items.push({ k: "assistant", id: `${d.messageId}-done`, ts, text: clip(sum, 20000) });
          }
        } else {
          items.push({ k: "tool", id: req.toolCallId, ts, name: req.name, input: cutInput(req.arguments ?? {}) });
        }
      }
    }
  } else if (t === "tool.execution_complete") {
    items.push({
      k: "result", id: `${d.toolCallId}-r`, of: d.toolCallId, err: d.success === false,
      text: clip(extractText(d.result?.content ?? d.result?.detailedContent ?? d.error?.message ?? d.error ?? ""), 4000), images: [],
    });
  } else if (t === "session.usage_record" && d.usage && !obj.agentId && !obj.parentAgentId) {
    const u = d.usage;
    const ctx = Number.isFinite(u.inputTokens) && u.inputTokens >= 0 && u.maxPromptTokens > 0
      ? Math.min(100, pct(u.inputTokens, u.maxPromptTokens)) : null;
    const cache = Number.isFinite(u.cacheReadTokens) && u.cacheReadTokens >= 0 && u.cacheReadTokens <= u.inputTokens
      ? pct(u.cacheReadTokens, u.inputTokens) : null;
    items.push(
      { k: "usage", ctx, cache, ts: ts ?? null },
      { k: "settings", model: u.modelDisplayName ?? u.model },
    );
  } else if (t === "session.mode_changed") {
    items.push({ k: "settings", mode: d.newMode ?? d.mode ?? d.agentMode });
  } else if (t === "session.error" || t === "session.warning") {
    items.push({ k: "note", id: obj.id ?? ts, text: clip(String(d.message ?? JSON.stringify(d)), 600) });
  }
}

function parseAgy(obj, items) {
  const t = obj.type, sid = `agy-${obj.step_index}`, ts = obj.created_at;
  if (t === "USER_INPUT") {
    let raw = obj.content ?? "";
    if (typeof raw === "string" && raw.includes("<USER_REQUEST>")) {
      const m = USER_REQ.exec(raw);
      if (m) raw = m[1];
    }
    const x = tidy(raw);
    if (x) items.push({ k: "user", id: sid, ts, text: clip(x, 8000), images: [] });
  } else if (t === "PLANNER_RESPONSE") {
    if (typeof obj.content === "string" && HAS_NON_WS.test(obj.content)) {
      items.push({ k: "assistant", id: sid, ts, text: clip(obj.content, 20000) });
    }
    if (Array.isArray(obj.tool_calls)) {
      for (let i = 0; i < obj.tool_calls.length; i++) {
        const tc = obj.tool_calls[i];
        items.push({ k: "tool", id: `${sid}-${i}`, ts, name: tc.name, input: cutInput(tc.args ?? {}) });
      }
    }
    items.push(
      { k: "usage", ctx: null, cache: pct(obj.cache_read_tokens, (obj.input_tokens ?? 0) + (obj.cache_read_tokens ?? 0)) },
      { k: "settings", model: obj.model },
    );
  } else if (t === "GENERIC" && obj.source === "MODEL") {
    items.push({ k: "result", id: sid, of: null, err: obj.status === "ERROR", text: clip(obj.content ?? "", 4000), images: [] });
  } else if (t === "ERROR_MESSAGE") {
    items.push({ k: "note", id: sid, text: clip(obj.error ?? "error", 600) });
  }
}

const PARSERS = { claude: parseClaude, codex: parseCodex, copilot: parseCopilot, agy: parseAgy };

export function parseJsonlChunk(kind, text) {
  const fn = PARSERS[kind];
  if (!fn || !text) return [];
  const items = [];
  let pos = 0;
  const len = text.length;
  while (pos < len) {
    let nl = text.indexOf("\n", pos);
    if (nl === -1) nl = len;
    if (nl > pos) {
      let end = nl;
      if (text.charCodeAt(end - 1) === 13) end--;
      if (end > pos) {
        try {
          const obj = JSON.parse(text.slice(pos, end));
          if (obj && typeof obj === "object") fn(obj, items);
        } catch {}
      }
    }
    pos = nl + 1;
  }
  return items;
}

// Reads only whole new lines from a local JSONL file. Uses O(1) stat + byte-range read when
// fs.stat/fs.open are available, falling back to fs.readFile on minimal host fs shims.
export async function readLocalJsonl(fs, filePath, since, maxBytes, kind) {
  if (!PARSERS[kind]) return null;
  let reset = false;
  if (typeof fs.stat === "function" && typeof fs.open === "function") {
    const st = await fs.stat(filePath);
    const size = st.size;
    if (since > size) { since = 0; reset = true; }
    if (size <= since) return { end: since, reset, items: [] };
    let start = since;
    if (since === 0 && size > maxBytes) start = size - maxBytes;
    const toRead = size - start;
    const buf = Buffer.allocUnsafe(toRead);
    const fh = await fs.open(filePath, "r");
    let bytesRead = 0;
    try {
      while (bytesRead < toRead) {
        const res = await fh.read(buf, bytesRead, toRead - bytesRead, start + bytesRead);
        if (!res.bytesRead) break;
        bytesRead += res.bytesRead;
      }
    } finally {
      await fh.close();
    }
    const lastNl = buf.lastIndexOf(10, bytesRead - 1);
    if (lastNl < 0) return { end: since, reset, items: [] };
    const end = start + lastNl + 1;
    // If we jumped into the middle of a large file, discard the partial first line.
    const bodyStart = since === 0 && start > 0 ? buf.indexOf(10) + 1 : 0;
    const text = bodyStart <= lastNl ? buf.toString("utf8", bodyStart, lastNl + 1) : "";
    return { end, reset, items: parseJsonlChunk(kind, text) };
  }

  // Fallback for host runtimes that only expose fs.readFile.
  if (typeof fs.stat === "function") {
    const st = await fs.stat(filePath);
    if (st.size <= since) return { end: since, reset: false, items: [] };
  }
  const raw = await fs.readFile(filePath);
  const buf = Buffer.isBuffer(raw) ? raw : Buffer.from(raw);
  const size = buf.length;
  if (since > size) { since = 0; reset = true; }
  if (size <= since) return { end: since, reset, items: [] };
  let start = since;
  if (since === 0 && size > maxBytes) start = size - maxBytes;
  const lastNl = buf.lastIndexOf(10, size - 1);
  if (lastNl < start) return { end: since, reset, items: [] };
  const end = lastNl + 1;
  const bodyStart = since === 0 && start > 0 ? buf.indexOf(10, start) + 1 : start;
  const text = bodyStart <= lastNl ? buf.toString("utf8", bodyStart, lastNl + 1) : "";
  return { end, reset, items: parseJsonlChunk(kind, text) };
}
