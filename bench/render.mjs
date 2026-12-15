// Run with Node 24. Pass a checkout path to measure a different revision with the same host.
import { Buffer } from "node:buffer";
import { performance } from "node:perf_hooks";
import { registerHooks } from "node:module";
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
for (let i = 0; i < count; i++) {
  const address = "host/t" + i, tab = "tab" + i;
  const quota = { provider: "claude", account: { id: "a" + i % 8 }, at: now - i,
    five_hour: { used: i % 100, resets: now + 3600000 }, seven_day: { used: 30, resets: now + 86400000 } };
  terms.push({ address, app: "claude", program: { icon: "claude.svg" }, labels: { "shepherd.quota": JSON.stringify(quota) } });
  ps.push({ terminal: address, tab, pane: i, cwd: "/work/" + i, program: { agent: true } });
  rooms.push({ id: "s" + i, machine: "host", tabs: [{ id: tab }] });
}
let reads = 0;
export class View {}
export const agents = () => (reads++, terms), terminals = agents, panes = () => (reads++, ps);
export const spaces = () => (reads++, rooms), machines = () => [], focused = () => ({ terminal: "host/t0" });
export const shared = key => store.get(key), setShared = (k,v) => store.set(k,v);
export const theme = () => ({}), props = theme, window = () => ({ active: true });
export const layout = () => null, home = layout, updates = layout, openOverlay = layout, closeOverlay = layout;
export const hc = layout, exec = layout, run = layout, watchFolder = layout;
const el = new Proxy({}, { get: () => div });
export function div() { return el; }
export const h_flex = div, v_flex = div, svg = div, image = div;
const mock = registerHooks({ resolve(name, context, next) {
  return ["herdr", "gpui-kit", "gpui-base"].includes(name)
    ? { url: import.meta.url, shortCircuit: true } : next(name, context);
} });
const load = file => import(pathToFileURL(resolve(root, "mods", file)));
const quotaModule = load("shepherd-quota/main.js");
export const TextView = div, TextareaState = div, Textarea = div, ScrollHandle = div, Popover = div;
export const settings = div, appHome = div, nextCommand = div, notify = div, checking = div;
const chatModule = load("shepherd-chat/main.js");
const spacesModule = load("workspace-agents/spaces.js");

async function measure() {
  const { default: Quota } = await quotaModule, { SpaceState } = await spacesModule;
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
      const t = terms[tick++ % count], q = JSON.parse(t.labels["shepherd.quota"]);
      q.at = now + tick;
      q.five_hour.used = tick % 100;
      t.labels["shepherd.quota"] = JSON.stringify(q);
      view.render(cx);
    },
    spaces: () => state.due(now, rooms, ps),
  };
  assert.equal(shared("shepherd.quota.accounts").flatMap(a => a.users).length, count);
  assert.equal(workloads.spaces().size, count);
  const chat = new Chat(), s = { items: [], results: new Map(), open: new Set() };
  globalThis.gc();
  const before = process.memoryUsage();
  const start = performance.now();
  for (let i = 0; i < 4000; i++) {
    const id = String(i), text = Buffer.alloc(4000, 65 + i % 26).toString();
    chat.take(s, [{ k: "tool", id }, { k: "result", of: i % 2 ? id : null, text }]);
  }
  const ms = performance.now() - start;
  globalThis.gc();
  const after = process.memoryUsage();
  assert.equal(s.items.length, 600);
  for (const item of s.items) assert.equal(s.results.get(item.id).text.length, 4000);
  console.log("CHAT " + JSON.stringify({ ms, heap: after.heapUsed - before.heapUsed, rss: after.rss, results: s.results.size }));
  for (const [name, work] of Object.entries(workloads)) {
    for (let i = 0; i < 30; i++) work();
    const rounds = Math.max(100, Math.ceil(25600 / count));
    globalThis.gc();
    reads = 0;
    writeSync(1, "START\n");
    const cpu = process.cpuUsage(), start = performance.now();
    for (let i = 0; i < rounds; i++) work();
    const ms = performance.now() - start, { user, system } = process.cpuUsage(cpu);
    globalThis.gc();
    console.log("END " + JSON.stringify({ name, rounds, ms, cpuMs: (user + system) / 1000, reads }));
  }
}

if (process.argv[4] === "child") {
  measure().catch(e => { console.error(e); process.exitCode = 1; });
} else {
  const samples = {};
  for (let i = 0; i < 5; i++) {
    const trace = execFileSync(process.execPath, ["--expose-gc", "--trace-gc-nvp", import.meta.filename,
      root, String(count), "child"], { encoding: "utf8", maxBuffer: 16 << 20 });
    const chat = JSON.parse(trace.split("CHAT ")[1].split("\n")[0]);
    for (const [k,v] of Object.entries(chat)) ((samples.chat ??= {})[k] ??= []).push(v);
    for (const block of trace.split("START\n").slice(1)) {
      const [gc, result] = block.split("END ");
      const { name, rounds, ...stats } = JSON.parse(result.split("\n")[0]);
      stats.allocated = [...gc.matchAll(/\ballocated=(\d+)/g)].reduce((sum, m) => sum + Number(m[1]), 0);
      const sample = samples[name] ??= {};
      for (const [k,v] of Object.entries(stats)) (sample[k] ??= []).push(v / rounds);
    }
  }
  for (const [name, sample] of Object.entries(samples)) {
    const median = Object.fromEntries(Object.entries(sample).map(([k,v]) => [k, +v.sort((a,b) => a-b)[2].toFixed(4)]));
    console.log(name, median);
  }
}
