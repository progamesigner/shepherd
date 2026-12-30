// Queries local credentials and provider usage endpoints, printing JSON to stdout.
// Replaces the embedded Bash FALLBACK script previously in shared/usage.js.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

const TIMEOUT_MS = 15_000;

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

function readJsonc(file) {
  try {
    const cleaned = fs.readFileSync(file, "utf8").replace(/^\s*\/\/.*$/gm, "");
    return JSON.parse(cleaned);
  } catch {
    return null;
  }
}

async function fetchJson(url, headers) {
  const res = await fetch(url, {
    headers: { Accept: "application/json", ...headers },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(text.slice(0, 160) || `HTTP ${res.status}`);
  try {
    return JSON.parse(text);
  } catch {
    throw new Error("unexpected answer");
  }
}

async function probeClaude(env) {
  const home = env.HOME || os.homedir();
  const dir = env.CLAUDE_CONFIG_DIR || path.join(home, ".claude");
  const conf = env.CLAUDE_CONFIG_DIR ? path.join(env.CLAUDE_CONFIG_DIR, ".claude.json") : path.join(home, ".claude.json");

  let token = readJson(path.join(dir, ".credentials.json"))?.claudeAiOauth?.accessToken || "";
  if (!token && process.platform === "darwin") {
    try {
      const raw = execFileSync("security", ["find-generic-password", "-s", "Claude Code-credentials", "-w"], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
        timeout: 4000,
      }).trim();
      token = JSON.parse(raw)?.claudeAiOauth?.accessToken || "";
    } catch {}
  }
  if (!token) return { error: "no Claude Code login" };

  const o = readJson(conf)?.oauthAccount ?? {};
  const account = {
    id: o.accountUuid ?? null,
    email: o.emailAddress ?? null,
    org: o.organizationName ?? null,
    organizationType: o.organizationType ?? null,
    seatTier: o.seatTier ?? null,
    tier: o.organizationRateLimitTier ?? null,
  };
  const usage = await fetchJson("https://api.anthropic.com/api/oauth/usage", {
    Authorization: `Bearer ${token}`,
    "anthropic-beta": "oauth-2025-04-20",
  });
  return { account, usage };
}

async function probeCodex(env) {
  const home = env.HOME || os.homedir();
  const auth = readJson(path.join(env.CODEX_HOME || path.join(home, ".codex"), "auth.json"));
  const token = auth?.tokens?.access_token || "";
  const id = auth?.tokens?.account_id || "";
  if (!token) return { error: "no Codex login" };

  const headers = { Authorization: `Bearer ${token}`, "User-Agent": "codex_cli_rs/0.1" };
  if (id) headers["ChatGPT-Account-Id"] = id;
  const usage = await fetchJson("https://chatgpt.com/backend-api/wham/usage", headers);
  return { account: { id: id || null }, usage };
}

async function probeCopilot(env) {
  const home = env.HOME || os.homedir();
  const copilotDir = env.COPILOT_HOME || path.join(home, ".copilot");
  const xdgData = env.XDG_DATA_HOME || path.join(home, ".local", "share");

  let token = "";
  const cfg = readJsonc(path.join(copilotDir, "config.json"));
  if (cfg?.authTokens && typeof cfg.authTokens === "object") {
    for (const entry of Object.values(cfg.authTokens)) {
      if (entry?.token) { token = entry.token; break; }
    }
  }
  if (!token) token = readJson(path.join(xdgData, "opencode", "auth.json"))?.["github-copilot"]?.refresh || "";
  if (!token) {
    try {
      token = execFileSync("gh", ["auth", "token"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 4000 }).trim();
    } catch {}
  }
  if (!token) return { error: "no Copilot login" };

  const body = await fetchJson("https://api.github.com/copilot_internal/user", {
    Authorization: `token ${token}`,
    "X-GitHub-Api-Version": "2025-04-01",
  });
  const usage = {
    login: body.login,
    copilot_plan: body.copilot_plan,
    quota_reset_date: body.quota_reset_date,
    quota_reset_date_utc: body.quota_reset_date_utc,
    quota_snapshots: body.quota_snapshots,
  };
  return { account: {}, usage };
}

async function probeOpenCode(env) {
  const home = env.HOME || os.homedir();
  const xdgData = env.XDG_DATA_HOME || path.join(home, ".local", "share");
  const dbPath = path.join(xdgData, "opencode", "opencode.db");
  if (!fs.existsSync(dbPath)) return { error: "no OpenCode data" };

  let credRaw = "";
  try {
    const { DatabaseSync } = await import("node:sqlite");
    const db = new DatabaseSync(dbPath, { readOnly: true });
    try {
      const row = db.prepare("select value from credential where integration_id = 'opencode' and active = 1 order by time_updated desc limit 1").get();
      credRaw = row?.value || "";
    } finally {
      db.close();
    }
  } catch {
    return { error: "no OpenCode Console login" };
  }
  if (!credRaw) return { error: "no OpenCode Console login" };

  let cred;
  try { cred = JSON.parse(credRaw); } catch { return { error: "unexpected OpenCode credential" }; }
  const token = cred.type === "oauth" ? cred.access : cred.key;
  const org = cred.metadata?.orgID || "";
  const expires = Math.floor(cred.expires || 0);
  if (!token || !org) return { error: "no OpenCode Console workspace" };
  if (expires !== 0 && expires <= Date.now()) {
    return { error: "OpenCode Console login expired; open OpenCode to refresh it" };
  }
  const server = String(cred.metadata?.server || "https://opencode.ai");
  const origin = server.replace(/^(https?:\/\/[^/]+).*/, "$1").replace(/\/\/console\.opencode\.ai$/, "//opencode.ai");
  const account = {
    id: cred.metadata?.accountID ?? null,
    email: cred.metadata?.email ?? null,
    org: cred.metadata?.orgName ?? null,
  };
  const usage = await fetchJson(`${origin}/zen/go/v1/usage`, {
    Authorization: `Bearer ${token}`,
    "x-opencode-org-id": org,
  });
  return { account, usage };
}

function probeAntigravity(env) {
  let result;
  try {
    result = JSON.parse(execFileSync("agy", ["usage", "--json"], {
      env, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: TIMEOUT_MS,
    }));
  } catch {
    return { error: "Could not run agy usage --json" };
  }
  if (result?.status !== "SUCCESS") return { error: "No Antigravity quota response" };
  const windows = [];
  const groups = result.command?.data?.groups;
  if (Array.isArray(groups)) {
    for (const group of groups) {
      if (!Array.isArray(group?.buckets)) continue;
      for (const bucket of group.buckets) {
        const { id, window, remaining_fraction: left, reset_time: resets } = bucket ?? {};
        if (typeof id !== "string" || !id || !Number.isFinite(left) || left < 0 || left > 1) continue;
        if (resets != null && (typeof resets !== "string" || !Number.isFinite(Date.parse(resets)))) continue;
        windows.push({ id, window, used: Math.round((1 - left) * 1000) / 10, resets: resets ?? null });
      }
    }
  }
  if (windows.length) return { usage: { windows } };
  if (typeof result.response !== "string") return { error: "No Antigravity quota response" };
  for (const line of result.response.split("\n")) {
    const [group, period, remaining, reset] = line.split("\t").map(s => s.trim());
    const model = /^Gemini Models$/i.test(group) ? "gemini" : /^Claude and GPT models$/i.test(group) ? "3p" : null;
    const span = period === "Weekly Limit Remaining" ? "weekly" : period === "Five Hour Limit Remaining" ? "5h" : null;
    if (!model || !span || !/^\d+(?:\.\d+)?%$/.test(remaining)) continue;
    const left = Number.parseFloat(remaining);
    if (left > 100 || (reset && !Number.isFinite(Date.parse(reset)))) continue;
    windows.push({ id: model + "-" + span, used: 100 - left, resets: reset || null });
  }
  return windows.length ? { usage: { windows } } : { error: "Unrecognized Antigravity limits" };
}

const PROBES = { antigravity: probeAntigravity, claude: probeClaude, codex: probeCodex, copilot: probeCopilot, opencode: probeOpenCode };

export async function runUsageProbe(args, env = process.env) {
  const provider = args[0];
  if (!provider || !Object.hasOwn(PROBES, provider)) {
    process.stdout.write(JSON.stringify({ error: "unknown provider" }) + "\n");
    return 0;
  }
  try {
    const out = await PROBES[provider](env);
    process.stdout.write(JSON.stringify(out) + "\n");
  } catch (err) {
    process.stdout.write(JSON.stringify({ error: String(err?.message ?? err) }) + "\n");
  }
  return 0;
}
