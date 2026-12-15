import { test } from "node:test";
import assert from "node:assert/strict";
import * as data from "../shared/data.js";
import { agentCard } from "../examples/agent.js";
import { journal } from "../shared/journal.js";
import { inventorySteps, delivery } from "../shared/inventory.js";
import { checkout } from "../shared/git.js";

test("a standalone mod can use plain Herdr, labels or a replacement source", () => {
  const t = { address: "mac/t1", title: "Worker", status: { state: "working" }, program: { name: "Claude" } };
  for (const value of [undefined, "null", "oops", "0", "[]"]) {
    t.labels = { "shepherd.session": value };
    assert.equal(data.session(t), null);
    assert.equal(agentCard(t).model, "Claude");
  }
  const source = { ...data, session: () => ({ model: "other" }) };
  assert.equal(agentCard(t, null, null, source).model, "other");
  t.labels["shepherd.session"] = '{"model":"Ultra","ctx":0}';
  const store = { "shepherd.quota.accounts": [{ users: ["t1"] }, { users: ["mac/t1"], windows: [{ left: 0 }] }],
    "shepherd.spaces.git": { home: { dirty: 2 } } };
  assert.deepEqual(agentCard(t, { id: "home" }, key => store[key]), {
    id: "mac/t1", name: "Worker", state: "working", model: "Ultra", context: 0,
    usage: [{ left: 0 }], git: { dirty: 2 },
  });
});

test("inventory resolves remote parents and receipts without a UI or shared store", () => {
  const steps = inventorySteps([{ id: "host/s", tabs: [] }], [], [
    { address: "host/t1", labels: { "herdr.space": "s" } },
    { address: "host/t2", parent: "host/t1", labels: { "shepherd.handoff": '{"from":"t1","title":"check","at":1}' } },
  ], []);
  const { desks } = steps.next().value;
  const child = desks.get("host/t2");
  assert.equal(child.space.id, "host/s");
  assert.deepEqual(delivery(child, desks), { from: "host/t1", to: "host/t2", title: "check", at: 1 });
});

test("journal resumes without duplicating states and limits retained events", () => {
  const map = new Map(), read = k => map.get(k), write = (k, v) => map.set(k, v);
  const start = () => journal({ getItem: read, setItem: write }, write);
  const agent = { address: "t7", status: "working" };
  start()([agent], 1);
  const update = start();
  update([agent], 2);
  assert.equal(data.events(read).length, 1);
  for (let i = 0; i < 401; i++) update([{ ...agent, status: i % 2 ? "working" : "idle" }], 3 + i);
  assert.equal(data.events(read).length, 400);
  update([agent], 4 * 86400000);
  assert.equal(data.events(read).length, 1);
});

test("checkout keeps remote worktree identity and distinguishes missing repos from outages", async () => {
  const results = ["# branch.head feature\n# branch.ab +3 -1\n? file", "/wt\n/repo/.git"];
  const place = { cwd: "/wt", on: "mac" };
  const { info } = await checkout(async (cmd, args, opts) => {
    assert.deepEqual(opts, place);
    return { code: 0, stdout: results.shift() };
  }, place);
  assert.equal(results.length, 0);
  assert.deepEqual(info, { branch: "feature", ahead: 3, behind: 1, dirty: 1, linked: true, name: "repo", repo: '["mac","/repo/.git"]' });
  for (const [stderr, retry] of [["not a git repository", false], ["offline", true]])
    assert.equal((await checkout(async () => ({ code: 1, stderr }), place)).retry, retry);
});

test("Git status shares branch counts and paths in one read without a shell", async () => {
  const { status } = await import("../shared/git.js");
  const files = [];
  const { info, upstream } = await status(async (cmd, args, opts) => {
    assert.equal(cmd, "git");
    assert.ok(args.includes("--no-optional-locks"));
    assert.equal(opts.cwd, "/a folder");
    return { code: 0, stdout: "# branch.head topic\n# branch.upstream origin/topic\n# branch.ab +3 -2\n? a file\n? another\n" };
  }, { cwd: "/a folder" }, line => files.push(line));
  assert.deepEqual(info, { branch: "topic", ahead: 3, behind: 2, dirty: 2 });
  assert.equal(upstream, "origin/topic");
  assert.deepEqual(files, ["? a file", "? another"]);
});
