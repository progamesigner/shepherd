// Records a task handoff receipt on another terminal in the same herdr-core.

import { execFileSync } from "node:child_process";
import { LABELS } from "../core/protocol.js";

export function runHandoff(args, env = process.env) {
  const from = env.HC_TERMINAL_ID;
  const [recipient, title] = args;
  if (!from || args.length !== 2 || !/^t[a-zA-Z0-9]+$/.test(recipient) || !title || recipient === from) {
    process.stderr.write("Usage from the sending terminal: shepherd handoff <recipient-id> <short task title>\n");
    return 2;
  }
  const receipt = JSON.stringify({ from, title: [...title].slice(0, 120).join(""), at: Date.now() });
  const r = execFileSync("hc", ["label", recipient, `${LABELS.handoff}=${receipt}`], { stdio: "ignore" });
  void r;
  return 0;
}
