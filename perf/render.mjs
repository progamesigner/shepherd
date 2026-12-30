// Run with Node 24 (`node --expose-gc perf/render.mjs`).
import { Buffer } from "node:buffer";
import { performance } from "node:perf_hooks";
import { mockHost } from "../tests/support/host.mjs";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { writeSync } from "node:fs";
import assert from "node:assert/strict";

const root = resolve(process.argv[2] ?? ".");
const count = Number(process.argv[3] ?? 256);
const store = new Map(), terms = [], ps = [], rooms = [];
const now = 1800000000000;
Date.now = () => now;
const usage = {};
store.set("shepherd.usage", usage);
for (let i = 0; i < count; i++) {
  const machine = "host" + (i % 8);
  const address = machine + "/t" + i, tab = "tab" + i;
  usage[machine] = {
    key: "claude:" + machine, machines: [machine], provider: "claude", account: { id: machine }, at: now - i,
    windows: [{ label: "5h", used: i % 100, resets: now + 3600000 }, { label: "7d", used: 30, resets: now + 86400000 }],
  };
  terms.push({ address, app: "claude", program: { icon: "claude.svg" }, labels: {} });
  ps.push({ terminal: address, tab, pane: i, cwd: "/work/" + i, program: { agent: true } });
  rooms.push({ id: "s" + i, machine, tabs: [{ id: tab }] });
}
let reads = 0;
export { View } from "../tests/support/host.mjs";
export const agents = () => (reads++, terms), terminals = agents, panes = () => (reads++, ps);
export const spaces = () => (reads++, rooms), machines = () => [], focused = () => ({ terminal: "host0/t0" });
export const shared = key => store.get(key), setShared = (k, v) => store.set(k, v);
export const theme = () => ({}), props = theme, window = () => ({ active: true });
export const layout = () => null, home = layout, updates = layout, openOverlay = layout, closeOverlay = layout;
export const hc = layout, exec = layout, run = layout, watchFolder = layout;
const el = new Proxy({}, { get: () => div });
export function div() { return el; }
export const h_flex = div, v_flex = div, svg = div, image = div;
export const TextView = div, TextareaState = div, Textarea = div, ScrollHandle = div, Popover = div;
export const pickFiles = div, settings = div, appHome = div, nextCommand = div, notify = div, checking = div;

const mock = mockHost(import.meta.url);
const load = file => import(pathToFileURL(resolve(root, "mods", file)));
const quotaModule = load("shepherd-workspace/views/quota.js");
const spacesModule = load("shepherd-workspace/state/spaces.js");
const chatModule = load("shepherd-chat/main.js");

async function measure() {
  const { default: Quota } = await quotaModule;
  const { SpaceState } = await spacesModule;
  const { default: Chat } = await chatModule;
  mock.deregister();
  globalThis.localStorage = { getItem: () => null };
  const cx = { timer: { every() {} }, spawn() {}, notify() {} };
  const view = new Quota(), state = new SpaceState(cx);
  view.init({}, cx);
  let tick = 0;
  const workloads = {
    quota: () => view.render(cx),
    changing: () => {
      const q = usage["host" + (tick++ % Math.min(count, 8))];
      q.at = now + tick;
      q.windows[0].used = tick % 100;
      view.render(cx);
    },
    spaces: () => state.due(now, rooms, ps),
  };
  assert.equal(shared("shepherd.quota.accounts").flatMap(a => a.users).length, count);
  assert.equal(workloads.spaces().size, count);
  const chat = new Chat(), s = { items: [], results: new Map(), open: new Set() };
  globalThis.gc?.();
  const before = process.memoryUsage();
  const start = performance.now();
  for (let i = 0; i < 4000; i++) {
    const id = String(i), text = Buffer.alloc(4000, 65 + (i % 26)).toString();
    chat.take(s, [{ k: "tool", id }, { k: "result", of: i % 2 ? id : null, text }]);
  }
  const ms = performance.now() - start;
  globalThis.gc?.();
  const after = process.memoryUsage();
  assert.equal(s.items.length, 600);
  for (const item of s.items) assert.equal(s.results.get(item.id).text.length, 4000);
  console.log("CHAT " + JSON.stringify({ ms, heap: after.heapUsed - before.heapUsed, rss: after.rss, results: s.results.size }));
  for (const [name, work] of Object.entries(workloads)) {
    for (let i = 0; i < 30; i++) work();
    const samples = [];
    for (let i = 0; i < 40; i++) {
      const t0 = performance.now();
      for (let j = 0; j < 20; j++) work();
      samples.push((performance.now() - t0) / 20);
    }
    samples.sort((a, b) => a - b);
    console.log(name.toUpperCase(), "median ms", samples[20].toFixed(3));
  }
}

measure().catch(err => { writeSync(2, String(err.stack ?? err) + "\n"); process.exit(1); });
