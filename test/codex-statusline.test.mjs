// Run: node --test test/*.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const BIN = fileURLToPath(new URL("../bin/shepherd-codex-statusline", import.meta.url));

// The footer's text for one statusline state, as Codex reads it.
function footer(state) {
  const request = { jsonrpc: "2.0", id: 1, method: "resources/read",
    params: { uri: "ui://shepherd-statusline/footer", _meta: { "com.openai/codex-statusline-state": state } } };
  const env = { ...process.env };
  delete env.HC_TERMINAL_ID;
  const reply = JSON.parse(execFileSync("python3", [BIN], { input: JSON.stringify(request) + "\n", env }));
  const tree = JSON.parse(reply.result.contents[0].text);
  return tree.children.map((c) => c.children.join("")).filter((s) => s !== "·");
}
const limits = (primary, secondary) => ({ account: { rate_limits: [{ limit_id: "codex", limit_name: null, primary_limit: primary, secondary_limit: secondary }] } });
const window = (used, minutes) => ({ used_percent: used, window_minutes: minutes, resets_at: 1797779231 });

test("a weekly primary window is labelled weekly, with no 5h", () => {
  const items = footer(limits(window(1, 10080), null));
  assert.ok(items.includes("weekly 99% left"), items.join(" | "));
  assert.ok(!items.some((s) => s.startsWith("5h")), items.join(" | "));
});

test("5h and weekly windows are labelled by their length", () => {
  const items = footer(limits(window(83, 300), window(88, 10080)));
  assert.deepEqual(items.filter((s) => s.endsWith("left")), ["5h 17% left", "weekly 12% left"]);
});
