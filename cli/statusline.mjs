// Status line renderer for Claude Code, Copilot CLI, and Antigravity CLI.

import fs from "node:fs";
import path from "node:path";
import { execFileSync, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const CLI_ENTRY = fileURLToPath(new URL("./shepherd.mjs", import.meta.url));

function usageText(agent) {
  const modes = agent === "claude" ? "auto|silent|compact|full|cache" : "auto|silent|compact|full";
  return `Usage: shepherd statusline ${agent} [--mode ${modes}]\nDefault: auto (cache for Claude inside hc, silent for other agents; compact outside).\n`;
}

function formatCache(data, nowSec = Math.floor(Date.now() / 1000)) {
  const cache = data?.prompt_cache;
  if (!cache || typeof cache !== "object" || Array.isArray(cache)) return "Cache —";
  if (cache.warm === false || cache.caching_observed === false || (typeof cache.expires_at === "number" && cache.expires_at <= nowSec)) {
    return "Cache cold";
  }
  const pct = typeof cache.hit_ratio === "number" && cache.hit_ratio >= 0 && cache.hit_ratio <= 1
    ? `Cache ${Math.floor(cache.hit_ratio * 100)}%`
    : "Cache —";
  if (typeof cache.expires_at === "number") {
    const d = new Date(cache.expires_at * 1000);
    if (!Number.isNaN(d.getTime())) {
      const hh = String(d.getHours()).padStart(2, "0");
      const mm = String(d.getMinutes()).padStart(2, "0");
      return `${pct} · expires ${hh}:${mm}`;
    }
  }
  return pct;
}

function gitBranch(cwd) {
  if (!cwd) return "";
  try {
    return execFileSync("git", ["--no-optional-locks", "-C", cwd, "symbolic-ref", "--short", "-q", "HEAD"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 2000,
    }).trim();
  } catch {
    return "";
  }
}

export async function runStatusline(agent, args, env = process.env) {
  let mode = "auto";
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--help" || args[i] === "-h") {
      process.stdout.write(usageText(agent));
      return 0;
    }
    if (args[i] === "--mode") {
      if (i + 1 >= args.length) {
        process.stderr.write(usageText(agent));
        return 2;
      }
      mode = args[++i];
    } else {
      process.stderr.write(usageText(agent));
      return 2;
    }
  }

  const valid = agent === "claude"
    ? ["auto", "silent", "compact", "full", "cache"]
    : ["auto", "silent", "compact", "full"];
  if (!valid.includes(mode)) {
    process.stderr.write(usageText(agent));
    return 2;
  }

  let raw = "";
  try { raw = fs.readFileSync(0, "utf8"); } catch {}

  if (env.HC_TERMINAL_ID) {
    try {
      const child = spawn(process.execPath, [CLI_ENTRY, "report"], {
        stdio: ["pipe", "ignore", "ignore"],
        detached: true,
        env,
      });
      child.on("error", () => {});
      child.stdin.end(raw);
      child.unref();
    } catch {}
  }

  if (mode === "auto") {
    if (!env.HC_TERMINAL_ID) mode = "compact";
    else if (agent === "claude") mode = "cache";
    else mode = "silent";
  }

  if (mode === "silent") return 0;

  let data;
  try { data = JSON.parse(raw); } catch { return 0; }

  if (mode === "cache") {
    process.stdout.write(`${formatCache(data)}\n`);
    return 0;
  }

  const cwd = data?.workspace?.current_dir || data?.cwd || "";
  const model = data?.model?.display_name || data?.model?.id || "?";
  const ctxRaw = data?.context_window?.current_context_used_percentage ?? data?.context_window?.used_percentage;
  const ctx = typeof ctxRaw === "number" && ctxRaw >= 0 ? Math.floor(ctxRaw) : null;
  const effort = data?.effort?.level || "";
  const cost = typeof data?.cost?.total_cost_usd === "number" ? data.cost.total_cost_usd : null;

  const project = path.basename(cwd.replace(/\/+$/, "")) || "~";
  const branch = gitBranch(cwd);

  let out = `${project}${branch ? ` · ${branch}` : ""} | ${model}`;
  if (ctx !== null) out += ` | ctx ${ctx}%`;
  if (mode === "full") {
    if (effort) out += ` | effort ${effort}`;
    if (cost !== null) out += ` | $${cost}`;
  }
  process.stdout.write(`${out}\n`);
  return 0;
}
