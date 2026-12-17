// Codex status line MCP server (newline-delimited JSON-RPC over stdio).
// Pure Node.js ESM; replaces the previous Python implementation.

import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { execFileSync, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const CLI_ENTRY = fileURLToPath(new URL("./shepherd.mjs", import.meta.url));
const URI = "ui://shepherd-statusline/footer";
const TOOL = {
  name: "statusline",
  title: "Shepherd",
  description: "Codex's footer, and its model and context for Shepherd in Herdr App.",
  inputSchema: { type: "object", properties: {} },
  _meta: { "openai/ui": { entrypoints: [{ type: "statusline", resourceUri: URI }] } },
};
const GIT_EVERY_MS = 5000;
const VALID_MODES = ["silent", "compact", "full", "auto"];

const gitCache = new Map();
let lastReported = null;

function runGit(cwd, ...args) {
  try {
    return execFileSync("git", ["--no-optional-locks", "-c", "core.fsmonitor=false", ...args], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 2000,
    }).trim();
  } catch {
    return null;
  }
}

function readGit(cwd) {
  const cached = gitCache.get(cwd);
  const now = Date.now();
  if (cached && now - cached.at < GIT_EVERY_MS) return cached.info;
  let info = null;
  const top = runGit(cwd, "rev-parse", "--show-toplevel");
  if (top !== null) {
    const branch = runGit(cwd, "symbolic-ref", "--quiet", "--short", "HEAD");
    const originHead = runGit(cwd, "symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD");
    const base = originHead || ["main", "master"].find(b => runGit(cwd, "rev-parse", "--verify", "--quiet", b) !== null) || null;
    const fork = base ? runGit(cwd, "merge-base", base, "HEAD") : null;
    const stat = fork ? runGit(cwd, "diff", "--shortstat", fork, "HEAD") : null;
    let add = 0, rm = 0;
    if (stat) {
      for (const part of stat.split(",")) {
        const n = Number(part.trim().split(/\s+/)[0]) || 0;
        if (part.includes("insertion")) add = n;
        else if (part.includes("deletion")) rm = n;
      }
    }
    info = { top, branch, changes: fork ? [add, rm] : null };
  }
  gitCache.set(cwd, { at: now, info });
  return info;
}

function isFast(model) {
  return `${model?.service_tier || ""} ${model?.service_tier_display_name || ""}`.toLowerCase().includes("fast");
}

function reportThread(thread, env) {
  if (!env.HC_TERMINAL_ID) return;
  const model = thread?.model ?? {};
  const usage = thread?.usage ?? {};
  if (!model.display_name) return;
  const ctx = usage.context ?? {};
  const total = usage.total ?? {};
  const cached = total.cache_read_input_tokens;
  const given = total.total_input_tokens;
  const payload = JSON.stringify({
    model: { display_name: model.display_name, id: model.id ?? null },
    effort: { level: model.reasoning_level ?? null },
    fast_mode: isFast(model),
    context_window: {
      used_percentage: ctx.used_percentage ?? null,
      total_input_tokens: ctx.used_tokens ?? null,
      context_window_size: ctx.context_window_size ?? null,
    },
    prompt_cache: { hit_ratio: typeof cached === "number" && given ? cached / given : null },
  });
  if (payload === lastReported) return;
  lastReported = payload;
  try {
    const child = spawn(process.execPath, [CLI_ENTRY, "report"], {
      stdio: ["pipe", "ignore", "ignore"],
      detached: true,
      env,
    });
    child.on("error", () => {});
    child.stdin.end(payload);
    child.unref();
  } catch {}
}

function pctLeft(window) {
  const used = window?.used_percent;
  return typeof used === "number" ? Math.max(0, Math.round(100 - used)) : null;
}

function windowLength(window) {
  const minutes = window?.window_minutes;
  if (typeof minutes !== "number" || minutes <= 0) return null;
  if (minutes === 7 * 24 * 60) return "weekly";
  return minutes >= 1440 && minutes % 1440 === 0 ? `${Math.round(minutes / 1440)}d` : `${Math.round(minutes / 60)}h`;
}

export function renderFooter(state, mode = "full", env = process.env) {
  const thread = state?.thread ?? {};
  const model = thread.model ?? {};
  reportThread(thread, env);
  const effective = mode === "auto" ? (env.HC_TERMINAL_ID ? "silent" : "compact") : mode;
  const items = [];
  const name = [model.display_name, model.reasoning_level].filter(Boolean).join(" ");
  const used = thread.usage?.context?.used_percentage;

  if (effective === "full") {
    const cwd = thread.workspace?.cwd;
    const g = cwd && fs.existsSync(cwd) && fs.statSync(cwd).isDirectory() ? readGit(cwd) : null;
    const push = (value, color) => {
      if (items.length) items.push({ type: "text", props: { color: "status-metadata" }, children: ["·"] });
      items.push({ type: "text", props: { color }, children: [value] });
    };
    if (cwd) push(path.basename((g?.top || cwd).replace(/\/+$/, "")) || cwd, "status-path");
    if (g?.branch) push(g.branch, "status-branch");
    if (g?.changes) {
      const [add, rm] = g.changes;
      push(add || rm ? `+${add} -${rm}` : "No changes", "status-branch");
    }
    const tier = model.service_tier_display_name || (isFast(model) ? "Fast" : null);
    if (tier) push(`${isFast(model) ? "⚡ " : ""}${tier}`, "status-mode");
    if (name) push(name, "status-model");
    push(`Context ${typeof used === "number" ? Math.round(used) : 0}% used`, "status-usage");
    const limits = state?.account?.rate_limits ?? [];
    const codex = limits.find(r => r?.limit_id === "codex") ?? limits[0] ?? null;
    const windows = [codex?.primary_limit, codex?.secondary_limit].filter(Boolean)
      .sort((a, b) => (a.window_minutes ?? 0) - (b.window_minutes ?? 0));
    for (const w of windows) {
      const n = pctLeft(w), label = windowLength(w);
      if (n !== null && label) push(`${label} ${n}% left`, "status-limit");
    }
  } else if (effective === "compact") {
    const parts = [];
    if (name) parts.push(name);
    if (typeof used === "number") parts.push(`${Math.round(used)}% ctx`);
    if (parts.length) {
      items.push({ type: "text", props: { color: "status-metadata" }, children: [parts.join(" · ")] });
    }
  }

  return { type: "row", props: { gap: 1, rowGap: 0, wrap: "wrap" }, children: items };
}

export function respondMcp(method, params, mode = "full", env = process.env) {
  if (method === "initialize") {
    return {
      protocolVersion: "2025-06-18",
      capabilities: { tools: {}, resources: {} },
      serverInfo: { name: "shepherd-statusline", version: "2.0" },
    };
  }
  if (method === "ping") return {};
  if (method === "tools/list") return { tools: [TOOL] };
  if (method === "tools/call") {
    if (params?.name !== TOOL.name) throw Object.assign(new Error("Unknown tool name"), { code: -32602 });
    return { content: [{ type: "text", text: `The statusline resource is ${URI}.` }] };
  }
  if (method === "resources/list") return { resources: [{ name: "footer", uri: URI, mimeType: "application/json" }] };
  if (method === "resources/templates/list") return { resourceTemplates: [] };
  if (method === "resources/read") {
    if (params?.uri !== URI) throw Object.assign(new Error("Unknown resource URI"), { code: -32602 });
    const state = params?._meta?.["com.openai/codex-statusline-state"] ?? {};
    return { contents: [{ uri: URI, mimeType: "application/json", text: JSON.stringify(renderFooter(state, mode, env)) }] };
  }
  throw Object.assign(new Error("Method not found"), { code: -32601 });
}

export async function runCodexMcp(args, env = process.env) {
  let mode = "full";
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--help" || args[i] === "-h") {
      process.stdout.write("Usage: shepherd statusline codex [--mode silent|compact|full|auto]\n");
      return 0;
    }
    if (args[i] === "--mode") {
      if (i + 1 >= args.length || !VALID_MODES.includes(args[i + 1])) {
        process.stderr.write("Usage: shepherd statusline codex [--mode silent|compact|full|auto]\n");
        return 2;
      }
      mode = args[++i];
    } else if (args[i].startsWith("--mode=")) {
      const v = args[i].slice(7);
      if (!VALID_MODES.includes(v)) {
        process.stderr.write("Usage: shepherd statusline codex [--mode silent|compact|full|auto]\n");
        return 2;
      }
      mode = v;
    } else {
      process.stderr.write("Usage: shepherd statusline codex [--mode silent|compact|full|auto]\n");
      return 2;
    }
  }

  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line.trim()) continue;
    const reply = { jsonrpc: "2.0", id: null };
    try {
      const req = JSON.parse(line);
      if (!req || typeof req !== "object" || Array.isArray(req) || typeof req.method !== "string") {
        reply.error = { code: -32600, message: "Invalid request" };
      } else if (!Object.hasOwn(req, "id")) {
        continue;
      } else {
        reply.id = req.id;
        reply.result = respondMcp(req.method, req.params ?? {}, mode, env);
      }
    } catch (err) {
      if (err instanceof SyntaxError) reply.error = { code: -32700, message: "Parse error" };
      else if (err?.code === -32601) reply.error = { code: -32601, message: "Method not found" };
      else reply.error = { code: -32602, message: "Invalid parameters" };
    }
    process.stdout.write(JSON.stringify(reply) + "\n");
  }
  return 0;
}
