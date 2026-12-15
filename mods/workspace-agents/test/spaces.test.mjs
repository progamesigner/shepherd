import { test } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

export const spaces = () => [], panes = spaces, machines = () => machinesNow, window = () => ({ active: true });
export const div = spaces, svg = spaces, h_flex = spaces, hc = spaces, exec = spaces;
export const shared = spaces, setShared = spaces, watchFolder = spaces;
let machinesNow = [];
const hooks = registerHooks({ resolve(name, context, next) {
  return ["herdr", "gpui-kit", "gpui-base"].includes(name)
    ? { url: import.meta.url, shortCircuit: true } : next(name, context);
} });
const ready = import("../spaces.js");
globalThis.localStorage = { getItem: () => null };

test("Git checks follow the first pane, a finished job, directory changes and reconnection", async () => {
  const { SpaceState } = await ready;
  hooks.deregister();
  const state = new SpaceState({ spawn() {}, timer: { every() {} } });
  const sp = [{ id: "mac/a", machine: "mac", tabs: [{ id: "a" }, { id: "b" }] },
    { id: "local", tabs: [], folder: "/checkout" }, { id: "empty", tabs: [] }];
  const ps = [{ tab: "b", pane: 1, cwd: "/linked", status: "working", terminal: "mac/t1", program: { agent: true } },
    { tab: "a", pane: 2, cwd: "/ignored", terminal: "mac/t2" }];
  const remote = '["mac","/linked"]', local = '[null,"/checkout"]';
  const due = () => [...state.due(5000, sp, ps)];
  assert.deepEqual(due(), [remote, local]);
  state.git[remote] = { repo: "repo" };
  state.git[local] = { repo: "repo" };
  assert.deepEqual(due(), []);
  ps[0].status = "done";
  assert.deepEqual(due(), [remote, local]);
  machinesNow = [{ name: "mac", layout: "offline" }];
  assert.deepEqual(due(), []);
  machinesNow[0].layout = "ready";
  assert.deepEqual(due(), [remote]);
  ps.shift();
  assert.deepEqual(due(), ['["mac","/ignored"]']);
  state.git['["mac","/ignored"]'] = null;
  assert.deepEqual(due(), []);
  sp[0].folder = "/linked";
  assert.deepEqual([...state.due(5000, sp, [])], [remote]);
});

test("a nested helper keeps its branch lines, ignoring finished helpers and parent cycles", async () => {
  const { descendants } = await import("../tree.js");
  const live = (address, parent) => ({ address, parent, state: "live" });
  const rows = descendants([live("b", "a"), live("c", "b"), live("d", "a"), live("a", "c"),
    { ...live("e", "a"), state: "finished" }]);
  assert.deepEqual(rows("a").map(r => [r.t.address, r.lines.join("")]), [["b", "├"], ["c", "│└"], ["d", "└"]]);
  assert.deepEqual(rows("e"), []);
});
