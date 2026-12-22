// Reads statusline JSON from stdin and writes shepherd.session / shepherd.quota labels via hc.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { LABELS } from "../core/protocol.js";

function readStdin() {
  try {
    return fs.readFileSync(0, "utf8");
  } catch {
    return "";
  }
}

function cacheDir(env) {
  const base = env.XDG_CACHE_HOME || path.join(env.HOME || os.homedir(), ".cache");
  const dir = path.join(base, "shepherd");
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function readClaudeAccount(cache, env) {
  const conf = env.CLAUDE_CONFIG_DIR
    ? path.join(env.CLAUDE_CONFIG_DIR, ".claude.json")
    : path.join(env.HOME || os.homedir(), ".claude.json");
  if (!fs.existsSync(conf)) return {};
  const hash = crypto.createHash("sha256").update(conf).digest("hex").slice(0, 12);
  const cacheFile = path.join(cache, `account-${hash}.json`);
  try {
    const st = fs.statSync(cacheFile);
    if (st.size > 0 && Date.now() - st.mtimeMs < 10 * 60_000) {
      return JSON.parse(fs.readFileSync(cacheFile, "utf8"));
    }
  } catch {}
  try {
    const raw = JSON.parse(fs.readFileSync(conf, "utf8"));
    const o = raw?.oauthAccount ?? {};
    const account = {
      id: o.accountUuid ?? null,
      email: o.emailAddress ?? null,
      org: o.organizationName ?? null,
      organizationType: o.organizationType ?? null,
      seatTier: o.seatTier ?? null,
      tier: o.organizationRateLimitTier ?? null,
    };
    const tmp = `${cacheFile}.${process.pid}`;
    fs.writeFileSync(tmp, JSON.stringify(account));
    fs.renameSync(tmp, cacheFile);
    return account;
  } catch {
    return {};
  }
}

export function buildReportPayloads(data, account = {}) {
  const displayName = data?.model?.display_name ?? null;
  const split = typeof displayName === "string"
    ? /^(.*\S)\s*\(([A-Za-z][A-Za-z -]*)\)$/.exec(displayName)
    : null;

  const ctxRaw = data?.context_window?.current_context_used_percentage ?? data?.context_window?.used_percentage;
  const totalIn = data?.context_window?.total_input_tokens;
  const ctxSize = data?.context_window?.context_window_size;
  const hitRatio = data?.prompt_cache?.hit_ratio;
  const pr = data?.pr;

  const session = {
    v: 1,
    model: split ? split[1] : displayName,
    effort: data?.effort?.level ?? (split ? split[2].toLowerCase() : null),
    thinking: Boolean(data?.thinking?.enabled),
    fast: Boolean(data?.fast_mode),
    ctx: typeof ctxRaw === "number" ? Math.floor(ctxRaw) : null,
    tokens: typeof totalIn === "number" && totalIn > 0 ? totalIn : null,
    size: typeof ctxSize === "number" && ctxSize > 0 ? ctxSize : null,
    model_id: data?.model?.id ?? null,
    cache: typeof hitRatio === "number" ? Math.floor(hitRatio * 100) : null,
    pr: typeof pr?.number === "number"
      ? { n: pr.number, url: pr.url ?? null, state: pr.review_state ?? null, kind: pr.kind ?? null }
      : null,
  };

  let quota = null;
  const rate = data?.rate_limits;
  const pickWindow = w => (typeof w?.used_percentage === "number"
    ? { used: w.used_percentage, resets: w.resets_at ?? null }
    : null);
  const five = pickWindow(rate?.five_hour);
  const seven = pickWindow(rate?.seven_day);
  if (five || seven) {
    const { tier, ...acctNoTier } = account;
    const plan = data?.plan_type === "max" && tier === "default_claude_max_20x"
      ? tier
      : (data?.plan_type ?? tier ?? null);
    quota = {
      v: 1,
      provider: "claude",
      account: acctNoTier,
      plan,
      ...(five ? { five_hour: five } : {}),
      ...(seven ? { seven_day: seven } : {}),
    };
  } else if (data?.quota && typeof data.quota === "object" && !Array.isArray(data.quota) && (data.product === "antigravity" || data.plan_tier)) {
    const windows = Object.entries(data.quota)
      .filter(([, v]) => typeof v?.remaining_fraction === "number")
      .map(([id, v]) => ({
        id,
        used: Math.round((1 - v.remaining_fraction) * 1000) / 10,
        resets: v.reset_time ?? null,
      }));
    if (windows.length) {
      quota = {
        v: 1,
        provider: "antigravity",
        account: { id: data.email ?? null, email: data.email ?? null },
        plan: data.plan_tier ?? null,
        windows,
      };
    }
  }

  return { session, quota };
}

function findAgyAncestor(terminalId) {
  try {
    const out = execFileSync("hc", ["get", terminalId], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 2000 });
    const info = JSON.parse(out);
    if (info?.foreground?.name === "agy" && Number.isInteger(info?.foreground?.pid)) {
      process.kill(info.foreground.pid, 0);
      return info.foreground.pid;
    }
  } catch {}
  let pid = process.pid;
  while (pid > 1) {
    try {
      const comm = execFileSync("ps", ["-o", "comm=", "-p", String(pid)], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
      if (path.basename(comm) === "agy") return pid;
      pid = Number(execFileSync("ps", ["-o", "ppid=", "-p", String(pid)], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim());
    } catch {
      break;
    }
  }
  return null;
}

function readProcEnv(pid) {
  let raw = "";
  try {
    raw = fs.readFileSync(`/proc/${pid}/environ`, "utf8").replace(/\0/g, "\n");
  } catch {
    try {
      raw = execFileSync("ps", ["-wwE", "-o", "command=", "-p", String(pid)], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).replace(/ /g, "\n");
    } catch {}
  }
  let address = null, token = null;
  for (const line of raw.split("\n")) {
    if (line.startsWith("ANTIGRAVITY_LS_ADDRESS=")) address = line.slice(23).trim();
    else if (line.startsWith("ANTIGRAVITY_CSRF_TOKEN=")) token = line.slice(23).trim();
  }
  return address && token ? { address, token } : null;
}

function findAgyEndpoint(pid, visited = new Set()) {
  if (visited.has(pid)) return null;
  visited.add(pid);
  let children = [];
  try {
    const out = execFileSync("pgrep", ["-P", String(pid)], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    children = out.split(/\s+/).map(Number).filter(Boolean);
  } catch {
    return null;
  }
  for (const child of children) {
    const found = readProcEnv(child) || findAgyEndpoint(child, visited);
    if (found) return found;
  }
  return null;
}

async function agyRpc(method, address, token) {
  try {
    const res = await fetch(`http://${address}/exa.language_server_pb.LanguageServerService/${method}`, {
      method: "POST",
      headers: { "x-codeium-csrf-token": token, "Content-Type": "application/json" },
      body: "{}",
      signal: AbortSignal.timeout(4000),
    });
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}

async function enrichAntigravityQuota(quota, cache, terminalId) {
  const agyPid = findAgyAncestor(terminalId);
  if (!agyPid) return quota;

  // Clean up cache files belonging to exited agy processes.
  try {
    for (const file of fs.readdirSync(cache)) {
      const m = /^agy-(?:ls|quota)-(\d+)(?:\.json)?$/.exec(file);
      if (!m) continue;
      const pid = Number(m[1]);
      try { process.kill(pid, 0); } catch { fs.rmSync(path.join(cache, file), { force: true }); }
    }
  } catch {}

  const endpointFile = path.join(cache, `agy-ls-${agyPid}`);
  const liveFile = path.join(cache, `agy-quota-${agyPid}.json`);
  const found = findAgyEndpoint(agyPid);
  if (found) {
    fs.writeFileSync(endpointFile, `${found.address} ${found.token}\n`, { mode: 0o600 });
  }
  let address = null, token = null;
  try {
    const parts = fs.readFileSync(endpointFile, "utf8").trim().split(/\s+/);
    [address, token] = parts;
  } catch {
    return quota;
  }
  if (!address || !token || !/^(localhost|127\.0\.0\.1):\d+$/.test(address)) return quota;

  let live = null;
  try {
    const st = fs.statSync(liveFile);
    if (st.size > 0 && Date.now() - st.mtimeMs < 60_000) {
      live = JSON.parse(fs.readFileSync(liveFile, "utf8"));
    }
  } catch {}

  if (!live) {
    const summary = await agyRpc("RetrieveUserQuotaSummary", address, token);
    const status = await agyRpc("GetUserStatus", address, token);
    if (summary) {
      const windows = [];
      for (const g of summary?.response?.groups ?? []) {
        for (const b of g?.buckets ?? []) {
          if (typeof b?.remainingFraction !== "number") continue;
          windows.push({
            id: b.bucketId,
            group: g.displayName ?? null,
            window: b.window ?? null,
            used: Math.round((1 - b.remainingFraction) * 1000) / 10,
            resets: b.resetTime ?? null,
          });
        }
      }
      if (windows.length) {
        const u = status?.userStatus;
        live = {
          v: 1,
          provider: "antigravity",
          source: "language server",
          account: { id: u?.email ?? null, email: u?.email ?? null, name: u?.name ?? null },
          plan: u?.userTier?.name ?? u?.planStatus?.planInfo?.planName ?? null,
          windows,
        };
        const tmp = `${liveFile}.${process.pid}`;
        fs.writeFileSync(tmp, JSON.stringify(live));
        fs.renameSync(tmp, liveFile);
      }
    } else {
      fs.rmSync(endpointFile, { force: true });
      fs.rmSync(liveFile, { force: true });
    }
  }

  if (!live) return quota;
  return {
    ...live,
    account: {
      ...live.account,
      id: live.account?.id ?? quota.account?.id ?? null,
      email: live.account?.email ?? quota.account?.email ?? null,
    },
    plan: live.plan ?? quota.plan ?? null,
  };
}

export async function runReport(_args, env = process.env) {
  const terminalId = env.HC_TERMINAL_ID;
  if (!terminalId) return 0;

  const raw = readStdin();
  if (!raw.trim()) return 0;

  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    return 0;
  }

  let cache;
  try {
    cache = cacheDir(env);
  } catch {
    return 0;
  }

  const account = readClaudeAccount(cache, env);
  let { session, quota } = buildReportPayloads(data, account);
  if (quota?.provider === "antigravity") {
    quota = await enrichAntigravityQuota(quota, cache, terminalId);
  }

  // Idle sessions redraw with old limits, so only a new API response makes the quota newer.
  const clock = quota?.provider === "antigravity" ? null : data?.cost?.total_api_duration_ms ?? null;
  // Limits shown before the first response have no known age.
  if (clock === 0) quota = null;

  const sessionJson = JSON.stringify(session);
  const quotaBase = quota ? JSON.stringify(quota) : "";
  const signature = `${sessionJson}|${quotaBase}`;

  const key = `${env.HC_SCOPE || "default"}-${terminalId}`.replace(/[^A-Za-z0-9_.-]/g, "_");
  const stateFile = path.join(cache, `report-${key}`);
  const nowSec = Math.floor(Date.now() / 1000);

  let prev = null;
  try { prev = JSON.parse(fs.readFileSync(stateFile, "utf8")); } catch {}

  const at = clock !== null && prev?.clock === clock ? prev.at : nowSec;
  const save = written => fs.writeFileSync(stateFile, JSON.stringify({ signature, clock, at, written }));

  if (prev?.signature === signature && nowSec - prev.written < 300) {
    if (prev.clock !== clock) try { save(prev.written); } catch {}
    return 0;
  }

  const labels = [`${LABELS.session}=${sessionJson}`];
  if (quota) {
    labels.push(`${LABELS.quota}=${JSON.stringify({ at, ...quota })}`);
  }

  try {
    execFileSync("hc", ["label", terminalId, ...labels], { stdio: "ignore", timeout: 5000 });
    save(nowSec);
  } catch {}
  return 0;
}
