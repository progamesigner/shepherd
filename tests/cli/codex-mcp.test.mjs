import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { execFileSync } from "node:child_process";

const CLI = path.resolve("cli/shepherd.mjs");

function callMcp(args, requests, env = {}) {
  const input = requests.map(r => JSON.stringify(r)).join("\n") + "\n";
  const out = execFileSync(process.execPath, [CLI, "statusline", "codex", ...args], {
    input,
    env: { ...process.env, HC_TERMINAL_ID: "", ...env },
    encoding: "utf8",
  });
  return out.trim().split("\n").filter(Boolean).map(l => JSON.parse(l));
}

test("Codex MCP serves initialize, tools/list, resources/list, and resources/read in all modes", () => {
  const state = {
    thread: {
      model: { display_name: "GPT-5", reasoning_level: "high", service_tier: "fast" },
      usage: { context: { used_percentage: 42 } },
      workspace: { cwd: "/tmp" },
    },
    account: {
      rate_limits: [{
        limit_id: "codex",
        primary_limit: { used_percent: 30, window_minutes: 7 * 24 * 60 },
        secondary_limit: { used_percent: 10, window_minutes: 300 },
      }],
    },
  };
  const reqs = [
    { jsonrpc: "2.0", id: 1, method: "initialize", params: {} },
    { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} },
    { jsonrpc: "2.0", id: 3, method: "resources/read", params: { uri: "ui://shepherd-statusline/footer", _meta: { "com.openai/codex-statusline-state": state } } },
  ];
  const [init, tools, fullRead] = callMcp([], reqs);
  assert.equal(init.result.serverInfo.name, "shepherd-statusline");
  assert.equal(tools.result.tools[0].name, "statusline");
  const fullRow = JSON.parse(fullRead.result.contents[0].text);
  const fullText = fullRow.children.map(c => c.children[0]).join(" ");
  assert.match(fullText, /GPT-5 high/);
  assert.match(fullText, /Context 42% used/);
  assert.match(fullText, /5h 90% left/);
  assert.match(fullText, /weekly 70% left/);

  const [compactRead] = callMcp(["--mode", "compact"], [reqs[2]]);
  const compactRow = JSON.parse(compactRead.result.contents[0].text);
  assert.equal(compactRow.children[0].children[0], "GPT-5 high · 42% · –");

  const [silentRead] = callMcp(["--mode", "silent"], [reqs[2]]);
  assert.deepEqual(JSON.parse(silentRead.result.contents[0].text).children, []);

  const [autoInHc] = callMcp(["--mode", "auto"], [reqs[2]], { HC_TERMINAL_ID: "t5" });
  assert.deepEqual(JSON.parse(autoInHc.result.contents[0].text).children, []);
});

test("Codex MCP rejects invalid --mode before serving", () => {
  assert.throws(() => execFileSync(process.execPath, [CLI, "statusline", "codex", "--mode", "bogus"], { stdio: "ignore" }));
});
