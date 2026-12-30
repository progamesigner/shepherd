import test from "node:test";
import assert from "node:assert/strict";
import childProcess from "node:child_process";
import { syncBuiltinESMExports } from "node:module";

test("OpenCode sends only the reasoning flag when reasoning usage changes", async t => {
  const terminal = process.env.HC_TERMINAL_ID;
  process.env.HC_TERMINAL_ID = "t1";
  const reports = [];
  const stub = t.mock.method(childProcess, "spawn", (_, args) => ({
    on() {}, unref() {}, stdin: { on() {}, end(input) { reports.push({ args, ...JSON.parse(input) }); } },
  }));
  syncBuiltinESMExports();
  t.after(() => {
    stub.mock.restore();
    syncBuiltinESMExports();
    if (terminal === undefined) delete process.env.HC_TERMINAL_ID;
    else process.env.HC_TERMINAL_ID = terminal;
  });
  let tick;
  t.mock.method(globalThis, "setInterval", fn => { tick = fn; });
  const plugin = (await import("../../integrations/opencode/plugins/shepherd-session/tui.js")).default;
  const step = { type: "assistant", model: { providerID: "test", id: "demo" }, time: { completed: 1798592400000 }, tokens: { input: 10, reasoning: 3 } };
  let id = "demo";
  const stop = await plugin.setup({
    ui: { router: { current: () => ({ type: "session", sessionID: id }) } },
    data: { session: { message: { list: () => [step] } } },
    client: { model: { list: async () => ({ data: [] }) } },
  });
  tick();
  step.tokens = { input: 10, output: 3, reasoning: 0 };
  tick();
  id = null;
  tick();
  tick();
  stop();
  assert.equal(reports.length, 3);
  for (const r of reports) assert.deepEqual(r.args, ["hook", "opencode", "session.updated"]);
  assert.deepEqual(reports.slice(0, 2).map(r => r.session.thinking), [true, false]);
  assert.equal(reports[0].session.ctx_at, 1798592400000);
  assert.equal(reports[0].events[0].type, "session.started");
  assert.deepEqual(reports[1].events, []);
  assert.equal(reports[2].session, null);
  assert.equal(reports[2].events[0].type, "session.ended");
});
