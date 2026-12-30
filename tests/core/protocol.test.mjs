import test from "node:test";
import assert from "node:assert/strict";
import { agentCard } from "../../examples/agent.js";
import { inventorySteps, delivery } from "../../core/inventory.js";
import { journal } from "../../core/journal.js";
import { checkout, status } from "../../core/git.js";
import { badgeFor } from "../../mods/shepherd-workspace/state/badges.js";
import { descendants } from "../../mods/shepherd-workspace/state/tree.js";

test("a standalone mod can use plain Herdr, labels, or a replacement source", () => {
  const plain = agentCard({ address: "mac/t1", status: "idle", program: { name: "Claude" } });
  assert.deepEqual(plain, { id: "mac/t1", name: "mac/t1", state: "idle", model: "Claude", context: undefined, usage: undefined, git: null });

  const shared = k => ({
    "shepherd.quota.accounts": [{ users: ["mac/t2"], windows: [{ label: "5h", left: 60 }] }],
    "shepherd.spaces.git": { s1: { branch: "main", dirty: 2 } },
  }[k]);
  const labelled = agentCard(
    { address: "mac/t2", status: "working", labels: { "shepherd.session": JSON.stringify({ model: "Opus", ctx: 42 }) } },
    { id: "s1" },
    shared,
  );
  assert.equal(labelled.model, "Opus");
  assert.equal(labelled.context, 42);
  assert.equal(labelled.usage[0].left, 60);
  assert.equal(labelled.git.branch, "main");

  const custom = agentCard({ address: "x/t3", status: "done" }, { id: "s2" }, shared, {
    session: () => ({ model: "Custom", ctx: 10 }),
    accounts: () => [{ users: ["x/t3"], windows: [{ label: "7d", left: 80 }] }],
    accountFor: (l, a) => l.find(x => x.users.includes(a)),
    spaceGit: () => ({ branch: "dev" }),
  });
  assert.equal(custom.model, "Custom");
  assert.equal(custom.git.branch, "dev");
});

test("inventory resolves remote parents and handoff receipts without UI or shared store", () => {
  const spaces = [{ id: "m1/s1", name: "API", machine: "m1", active: true, tabs: [{ id: "m1/tb1", name: "work" }] }];
  const panes = [{ pane: "p1", tab: "m1/tb1", terminal: "m1/t1", cwd: "/repo" }];
  const terminals = [
    { address: "m1/t1", state: "live", status: "working", created_ms: 1000 },
    {
      address: "m1/t2", parent: "m1/t1", state: "live", status: "blocked",
      labels: { "shepherd.handoff": JSON.stringify({ from: "t1", title: "Review PR", at: 2000 }) },
    },
  ];
  const iter = inventorySteps(spaces, panes, terminals, []);
  let step = iter.next();
  while (!step.done) step = iter.next();
  const { desks, sites } = step.value;
  assert.equal(desks.get("m1/t2").space.id, "m1/s1");
  assert.equal(sites.get("m1").counts.blocked, 1);
  assert.deepEqual(delivery(desks.get("m1/t2"), desks), { from: "m1/t1", to: "m1/t2", title: "Review PR", at: 2000 });
});

test("journal resumes without duplicating states and trims retained events", () => {
  const map = new Map();
  const storage = { getItem: k => map.get(k) ?? null, setItem: (k, v) => map.set(k, v) };
  let published = null;
  const record = journal(storage, (_k, v) => { published = v; });
  record([{ address: "t1", status: "working", since: 1000 }], 1000);
  record([{ address: "t1", status: "working", since: 1000 }], 2000);
  assert.equal(published.length, 1);
  const resumed = journal(storage, (_k, v) => { published = v; });
  resumed([{ address: "t1", status: "working", since: 1000 }], 3000);
  assert.equal(published.length, 1);
  resumed([{ address: "t1", status: "done", since: 4000 }], 4000);
  assert.equal(published.length, 2);
});

test("git status and checkout parse branch counts and worktree identity", async () => {
  const exec = async (_cmd, args) => {
    if (args.includes("status")) {
      return { code: 0, stdout: "# branch.head feat\n# branch.upstream origin/feat\n# branch.ab +2 -1\n1 .M N... 100644 100644 100644 a b file.js\n", stderr: "" };
    }
    return { code: 0, stdout: "/work/wt\n/work/main/.git\n", stderr: "" };
  };
  const s = await status(exec, { on: "m1", cwd: "/work/wt" });
  assert.deepEqual(s.info, { branch: "feat", ahead: 2, behind: 1, dirty: 1, staged: 0, unstaged: 1, untracked: 0, conflicts: 0 });
  const c = await checkout(exec, { on: "m1", cwd: "/work/wt" });
  assert.equal(c.info.linked, true);
  assert.equal(c.info.name, "main");
});

test("sidebar shows only requests and actionable branch CI", () => {
  const term = { labels: { "shepherd.badge": "old", "shepherd.issue": '{"n":42}', "shepherd.preview": "https://example.com" } };
  assert.equal(badgeFor(term, { dirty: 3, linked: true }), null);
  const git = { ci: { state: "success" } };
  assert.equal(badgeFor(term, git), null);
  assert.equal(badgeFor(term, git, true).mark, "✓");
  assert.equal(badgeFor(term, { ci: { state: "pending" } }).mark, "◌");
  git.pr = { kind: "mr", n: 42, state: "approved", url: "javascript:alert(1)" };
  term.labels["shepherd.ci"] = '{"state":"failed"}';
  const b = badgeFor(term, git);
  assert.equal(b.number, "!42");
  assert.equal(b.color, "ansi2");
  assert.equal(b.mark, "✕");
  assert.equal(b.ink, "ansi1");
  assert.equal(b.url, null);
});

test("descendants keeps branch lines while ignoring finished helpers and cycles", () => {
  const kids = descendants([
    { address: "t1", state: "live" },
    { address: "t2", parent: "t1", state: "live" },
    { address: "t3", parent: "t2", state: "live" },
    { address: "t4", parent: "t1", state: "finished" },
    { address: "t1", parent: "t3", state: "live" },
  ]);
  const rows = kids("t1");
  assert.deepEqual(rows.map(r => [r.t.address, r.lines]), [["t2", ["└"]], ["t3", ["", "└"]]]);
});

test("a file can be both staged and unstaged without counting twice", async () => {
  const exec = async () => ({ code: 0, stdout: "1 MM file\n2 R. rename\n? new\nu UU conflict\n" });
  const { info } = await status(exec, {});
  assert.deepEqual([info.dirty, info.staged, info.unstaged, info.untracked, info.conflicts], [4, 2, 1, 1, 1]);
});
