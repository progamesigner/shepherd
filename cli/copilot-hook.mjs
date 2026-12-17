// Copilot CLI hook: emits OSC 7501 status updates to herdr-core and watches for Esc cancellations.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const SELF = fileURLToPath(import.meta.url);

function findTty() {
  try {
    const fd = fs.openSync("/dev/tty", "w");
    fs.closeSync(fd);
    return "/dev/tty";
  } catch {}
  try {
    let t = execFileSync("ps", ["-o", "tty=", "-p", String(process.ppid)], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    if (!t || t === "?" || t === "??") return null;
    if (!t.startsWith("/dev/")) t = `/dev/${t}`;
    const fd = fs.openSync(t, "w");
    fs.closeSync(fd);
    return t;
  } catch {
    return null;
  }
}

function writeStatus(state, tty, stateFile) {
  const record = state === "clear" ? "state=clear"
    : state === "blocked" ? "state=blocked:app=copilot:kind=permission"
    : `state=${state}:app=copilot`;
  try { fs.writeFileSync(tty, `\x1b]7501;${record}\x1b\\`); } catch {}
  try { fs.writeFileSync(stateFile, `${state}\n`); } catch {}
}

function countCancels(terminalId) {
  try {
    const screen = execFileSync("hc", ["read", "--lines", "0", terminalId], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 2000,
    });
    return (screen.match(/cancelled by user/gi) ?? []).length;
  } catch {
    return 0;
  }
}

async function runWatcher(terminalId, copilotPid, tty, stateFile, watchFile) {
  const cleanup = () => { try { fs.rmSync(watchFile, { force: true }); } catch {} };
  process.on("exit", cleanup);
  let seen = countCancels(terminalId);
  for (let i = 0; i < 900; i++) {
    await new Promise(r => setTimeout(r, 2000));
    let cur = "";
    try { cur = fs.readFileSync(stateFile, "utf8").trim(); } catch {}
    if (cur !== "working" && cur !== "blocked") break;
    try { process.kill(copilotPid, 0); } catch { break; }
    const now = countCancels(terminalId);
    if (now > seen) {
      writeStatus("idle", tty, stateFile);
      break;
    }
    seen = now;
  }
  cleanup();
}

export async function runCopilotHook(args, env = process.env) {
  if (args[0] === "--watch") {
    const [, terminalId, pidStr, tty, stateFile, watchFile] = args;
    await runWatcher(terminalId, Number(pidStr), tty, stateFile, watchFile);
    return 0;
  }

  let payload = "";
  try { payload = fs.readFileSync(0, "utf8"); } catch {}
  const terminalId = env.HC_TERMINAL_ID;
  if (!terminalId) return 0;

  const event = args[0];
  let next = null;
  if (event === "SessionStart" || event === "Stop") next = "idle";
  else if (["UserPromptSubmit", "PreToolUse", "PostToolUse", "postToolUseFailure"].includes(event)) next = "working";
  else if (event === "permissionRequest") next = "blocked";
  else if (event === "Notification") {
    try {
      const data = JSON.parse(payload);
      const type = data?.notification_type || data?.notificationType || "";
      if (type === "permission_prompt" || type.startsWith("elicitation")) next = "blocked";
    } catch {}
  } else if (event === "SessionEnd") next = "clear";

  if (!next) return 0;

  const stateDir = path.join(env.XDG_CACHE_HOME || path.join(env.HOME || os.homedir(), ".cache"), "shepherd");
  try { fs.mkdirSync(stateDir, { recursive: true }); } catch { return 0; }
  const key = `${env.HC_SCOPE || "default"}-${terminalId}`.replace(/[^A-Za-z0-9_.-]/g, "_");
  const stateFile = path.join(stateDir, `copilot-status-${key}`);
  const watchFile = `${stateFile}.watch`;

  const tty = findTty();
  if (!tty) return 0;

  writeStatus(next, tty, stateFile);
  if (next === "clear") {
    fs.rmSync(stateFile, { force: true });
    fs.rmSync(watchFile, { force: true });
    return 0;
  }

  if (next === "working" || next === "blocked") {
    try {
      const existing = Number(fs.readFileSync(watchFile, "utf8").trim());
      if (existing > 0) {
        process.kill(existing, 0);
        return 0;
      }
    } catch {}

    let copilotPid = 0;
    try {
      const info = JSON.parse(execFileSync("hc", ["get", terminalId], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 2000 }));
      copilotPid = Number(info?.foreground?.pid) || 0;
    } catch {}
    if (!copilotPid) return 0;

    try {
      const child = spawn(process.execPath, [SELF, "--watch", terminalId, String(copilotPid), tty, stateFile, watchFile], {
        stdio: "ignore",
        detached: true,
        env,
      });
      child.unref();
      fs.writeFileSync(watchFile, `${child.pid}\n`);
    } catch {}
  }
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === SELF && process.argv[2] === "--watch") {
  await runCopilotHook(process.argv.slice(2));
}
