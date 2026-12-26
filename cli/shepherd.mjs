#!/usr/bin/env node
// Unified Shepherd CLI entrypoint (Node.js ESM, zero external dependencies).

const USAGE = `Usage: shepherd statusline codex [--mode silent|compact|full|auto]
                                        Serve Codex's footer (default: full)
       shepherd statusline claude|copilot|antigravity [--mode auto|silent|compact|full]
                                        Read JSON and draw a status line (Claude also: cache)
       shepherd chat codex|opencode|copilot|antigravity
                                        Start a new conversation in Chat
       shepherd chat acp -- PROGRAM [ARGS...]
                                        Start an ACP agent over stdio
       shepherd report                  Read status line JSON from stdin
       shepherd usage claude|codex|copilot|opencode
                                        Query signed-in provider usage as JSON
       shepherd hook claude|copilot|antigravity|codex|opencode EVENT
                                        Report a harness hook event
       shepherd event emit|list|state ...
                                        Write or read canonical v2 activity events
       shepherd act <id> respond|prompt|cancel|handoff ...
                                        Send a structured action to a terminal
       shepherd open overview|swarm     Open Overview or toggle the Maestro sidebar
`;

const HOOK_HARNESSES = new Set(["claude", "antigravity", "codex", "opencode"]);
const STATUSLINE_AGENTS = new Set(["claude", "copilot", "antigravity"]);

async function main(argv) {
  const [cmd, sub, ...rest] = argv;
  if (!cmd || cmd === "help" || cmd === "-h" || cmd === "--help") {
    process.stdout.write(USAGE);
    return 0;
  }
  switch (cmd) {
    case "open":
      if ((sub === "overview" || sub === "swarm") && rest.length === 0) {
        const { spawnSync } = await import("node:child_process");
        const r = spawnSync("herdr-app", ["do", `shepherd-workspace.${sub}`], { stdio: "inherit" });
        return r.status ?? (r.error ? 1 : 0);
      }
      break;
    case "chat":
      if (sub === "rpc" && rest.length === 3) return (await import("./chat.mjs")).client(...rest);
      return (await import("./chat.mjs")).serve(sub, rest);
    case "report":
      return (await import("./report.mjs")).runReport(argv.slice(1));
    case "event":
      return (await import("./emit.mjs")).runEvent(argv.slice(1));
    case "act":
      return (await import("./act.mjs")).runAct(argv.slice(1));
    case "usage":
      return (await import("./usage-probe.mjs")).runUsageProbe(argv.slice(1));
    case "statusline":
      if (sub === "codex") return (await import("./codex-mcp.mjs")).runCodexMcp(rest);
      if (STATUSLINE_AGENTS.has(sub)) return (await import("./statusline.mjs")).runStatusline(sub, rest);
      break;
    case "hook":
      if (sub === "copilot") return (await import("./copilot-hook.mjs")).runCopilotHook(rest);
      if (HOOK_HARNESSES.has(sub)) return (await import("./hooks.mjs")).runHarnessHook(sub, rest);
      break;
  }
  process.stderr.write(USAGE);
  return 2;
}

const code = await main(process.argv.slice(2));
if (code) process.exitCode = code;
