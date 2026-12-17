#!/usr/bin/env node
// Unified Shepherd CLI entrypoint (Node.js ESM, zero external dependencies).

import { spawnSync } from "node:child_process";
import { runReport } from "./report.mjs";
import { runStatusline } from "./statusline.mjs";
import { runCodexMcp } from "./codex-mcp.mjs";
import { runCopilotHook } from "./copilot-hook.mjs";
import { runHandoff } from "./handoff.mjs";
import { runUsageProbe } from "./usage-probe.mjs";

const USAGE = `Usage: shepherd report                  Read status line JSON from stdin
       shepherd statusline codex [--mode silent|compact|full|auto]
                                        Serve Codex's footer (default: full)
       shepherd statusline claude|copilot|antigravity [--mode auto|silent|compact|full]
                                        Read JSON and draw a status line (Claude also: cache)
       shepherd hook copilot EVENT      Report a Copilot hook event
       shepherd handoff ID TITLE        Record a delivery on another terminal
       shepherd usage claude|codex|copilot|opencode
                                        Query signed-in provider usage as JSON
       shepherd open overview|swarm     Open Overview or toggle the Maestro sidebar
`;

async function main(argv) {
  const [cmd, sub, ...rest] = argv;
  if (!cmd || cmd === "help" || cmd === "-h" || cmd === "--help") {
    process.stdout.write(USAGE);
    return 0;
  }
  if (cmd === "open") {
    if ((sub === "overview" || sub === "swarm") && rest.length === 0) {
      const r = spawnSync("herdr-app", ["do", `shepherd-workspace.${sub}`], { stdio: "inherit" });
      return r.status ?? (r.error ? 1 : 0);
    }
    process.stderr.write(USAGE);
    return 2;
  }
  if (cmd === "report") return runReport(argv.slice(1));
  if (cmd === "handoff") return runHandoff(argv.slice(1));
  if (cmd === "usage") return runUsageProbe(argv.slice(1));
  if (cmd === "statusline") {
    if (sub === "codex") return runCodexMcp(rest);
    if (sub === "claude" || sub === "copilot" || sub === "antigravity") return runStatusline(sub, rest);
    process.stderr.write(USAGE);
    return 2;
  }
  if (cmd === "hook") {
    if (sub === "copilot") return runCopilotHook(rest);
    process.stderr.write(USAGE);
    return 2;
  }
  process.stderr.write(USAGE);
  return 2;
}

const code = await main(process.argv.slice(2));
if (code) process.exitCode = code;
