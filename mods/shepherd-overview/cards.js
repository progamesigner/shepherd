import { spaceGit } from "./data.js";
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { shared } from "herdr";
import { CLASH, badge, character, collisions, elapsed, signal, stuck, waiting } from "./overview.js";

const COLUMN = 400, CARD = 340, GAP = 16;
const BUSY = new Set(["working", "blocked", "error", "done"]);
export const HANDOFF = "#eed09b";
const words = { blocked: "Needs you", error: "Error", working: "Working", done: "Done", idle: "Idle", terminal: "Terminal" };

export const FILTERS = [
  { id: "wait", label: "Needs you", color: signal("blocked"), test: d => waiting(d) },
  { id: "working", label: "Working", color: signal("working"), test: d => d.state === "working" },
  { id: "clash", label: "Clash", color: CLASH, test: (d, clash) => clash.has(d.id) },
  { id: "hidden", label: "Hidden", color: signal("idle"), test: d => !d.space },
];

// An agent's sub-agents in the same space, depth first, with how deep each sits.
function family(d, kidsOf, depth = 0, seen = new Set()) {
  if (seen.has(d.id)) return [];
  seen.add(d.id);
  return [{ d, depth }, ...(kidsOf.get(d.id) ?? []).flatMap(k => family(k, kidsOf, depth + 1, seen))];
}

// Machines, their spaces and the agents to draw, filtered, in the sidebar's order.
export function model(snapshot, filter, order, saved = []) {
  const spaceRank = new Map(order.map((s, i) => [s.id, i]));
  const tabRank = new Map(order.flatMap(s => s.tabs.map(tab => tab.id)).map((id, i) => [id, i]));
  // The sidebar's machine order ("" is this computer); unlisted ones follow by name.
  const machineRank = new Map(saved.map((m, i) => [m || "This computer", i]));
  const rank = (map, id) => map.get(id) ?? Infinity;
  const all = [...snapshot.desks.values()], clash = collisions(all);
  const test = FILTERS.find(f => f.id === filter)?.test;
  const counts = Object.fromEntries(FILTERS.map(f => [f.id, all.filter(d => f.test(d, clash)).length]));
  const machines = [];
  for (const site of snapshot.sites.values()) {
    const spaces = [];
    for (const room of site.rooms.values()) {
      const ids = new Set(room.members.map(d => d.id)), kidsOf = new Map();
      for (const d of room.members) if (ids.has(d.parent)) kidsOf.set(d.parent, [...(kidsOf.get(d.parent) ?? []), d]);
      let roots = room.members.filter(d => !ids.has(d.parent)).map(d => ({ d, tree: family(d, kidsOf) }));
      if (test) roots = roots.filter(r => r.tree.some(x => test(x.d, clash)));
      if (!roots.length) continue;
      roots.sort((a, b) => rank(tabRank, a.d.tab?.id) - rank(tabRank, b.d.tab?.id) || (a.d.created ?? 0) - (b.d.created ?? 0));
      const members = roots.flatMap(r => r.tree.map(x => x.d));
      spaces.push({ room, roots, clash: members.filter(d => clash.has(d.id)).length, hidden: !room.id });
    }
    if (!spaces.length) continue;
    // Hidden terminals have no place in the sidebar, so they go last.
    spaces.sort((a, b) => (a.hidden ? Infinity : rank(spaceRank, a.room.id)) - (b.hidden ? Infinity : rank(spaceRank, b.room.id)));
    const members = spaces.flatMap(s => s.roots.flatMap(r => r.tree.map(x => x.d)));
    machines.push({ site, spaces, members, busy: members.some(d => BUSY.has(d.state)) });
  }
  const local = x => x.site.id === "This computer" ? 0 : 1;
  machines.sort((a, b) => rank(machineRank, a.site.id) - rank(machineRank, b.site.id) || local(a) - local(b)
    || a.site.name.localeCompare(b.site.name));
  return { machines, clash, counts, total: all.length };
}

// A machine's states as one thin bar: amber needs you, green works, blue done, the rest the track.
function health(members, t) {
  const total = members.length || 1;
  const parts = [[waiting, "blocked"], [d => d.state === "working", "working"], [d => d.state === "done", "done"]]
    .map(([test, state]) => [members.filter(test).length, state]).filter(([n]) => n);
  return h_flex().h(3).mx(4).rounded_full().overflow_hidden().bg(t.border)
    .children(parts.map(([n, state]) => div().h_full().w(n / total * 100 + "%").bg(signal(state))));
}

function summary(members) {
  const n = s => members.filter(d => d.state === s).length;
  const wait = members.filter(waiting).length, work = n("working"), done = n("done");
  return [members.length + " terminals", work && work + " working", wait && wait + " need you", done && done + " done"].filter(Boolean).join(" · ");
}

// An agent's head with its tag outside.
export function avatar(d, o, size, edge) {
  const { t, now } = o, inner = Math.round(size * 0.6), trip = o.trips.get(d.id), tag = badge(d, now, edge);
  return div().relative().size(size).flex_none().rounded_full().bg(t.raised)
    .child(div().absolute().inset_0().flex().items_center().justify_center().child(character(d, inner, now, false)))
    .when(Boolean(trip), el => el
      .child(div().absolute().inset_0().rounded_full().border_2().border_color(HANDOFF).loop("opacity", { from: 0, to: 1, period: 700 }))
      .child(div().absolute().top(-6).px(3).rounded(3).bg(HANDOFF).text_color("#263044").text_size(9).font_bold().child("✉")
        .loop("left", { from: -22, to: size - 10, period: 1400 })))
    .when(Boolean(tag), el => el.child(tag));
}

function row(r, o) {
  const { d, tree } = r, { t, now } = o, kids = tree.slice(1).filter(x => x.depth === 1), on = o.selected === d.id;
  const trip = o.trips.get(d.id), long = stuck(d, now);
  // Stopped while its account has nothing left: the quota, not a question.
  const spent = waiting(d) && o.spent?.(d);
  const sub = trip ? "✉ " + trip.title : spent ? "Out of quota" + (spent.resets ? " · ↻ " + spent.resets : "")
    : waiting(d) ? words[d.state] + " · " + elapsed(d.since)
    : (d.activity || words[d.state] || d.state) + (long ? " · no change for " + elapsed(d.since) : "");
  const ink = trip ? HANDOFF : spent ? CLASH : waiting(d) || d.state === "working" || d.state === "done" ? signal(d.state) : t.muted;
  // Sub-agents hang off a line to the right; an envelope runs along it while a handoff lands.
  const link = (k, w) => div().relative().w(w).h(2).flex_none().bg(t.border)
    .when(o.trips.get(k.id)?.from === d.id, el => el.child(div().absolute().top(-6).px(2).rounded(3).bg(HANDOFF)
      .text_color("#263044").text_size(8).font_bold().child("✉").loop("left", { from: -4, to: w - 6, period: 900 })));
  const all = tree.length - 1, pop = o.menuFor("row-" + d.id);
  const pile = h_flex().pl(4).flex_none().items_center()
    .children(kids.slice(0, 4).map(({ d: k }, i) => h_flex().items_center()
      .child(link(k, i ? 6 : 14))
      .child(div().size(22).rounded_full().bg(t.raised).flex().items_center().justify_center().child(character(k, 13, now, false)))))
    .when(all > Math.min(4, kids.length), el => el.child(div().pl(5).text_size(11).text_color(t.muted)
      .child("+" + (all - Math.min(4, kids.length)))));
  return v_flex().rounded(10).when(on, el => el.bg(t.hover)).when(Boolean(o.only && !o.only.has(d.id)), el => el.opacity(0.3))
    .child(h_flex().id("row-" + d.id).relative().gap(12).px(8).py(6).items_center().rounded(10).cursor_pointer()
      .on_size_change((z, cx) => o.measured("row-" + d.id, z.height, cx))
      .when(!on, el => el.hover(s => s.bg(t.hover)))
      .tooltip(d.label + " · " + (words[d.state] ?? d.state) + (Number.isFinite(d.ctx) ? " · context " + (100 - d.ctx) + "% left" : "")
        + (o.m.clash.has(d.id) ? "\nShares a checkout with another working agent" : ""))
      .on_click((_e, cx) => { cx.stop_propagation(); o.select(on ? null : d, cx); })
      .on_mouse_down("right", (e, cx) => { cx.stop_propagation();
        o.openMenu({ key: "row-" + d.id, d, space: d.space, machine: d.machine, cwd: d.cwd }, e, cx); })
      .when(Boolean(pop), el => el.child(pop))
      .child(avatar(d, o, 38, on ? t.hover : t.surface))
      .child(v_flex().flex_1().min_w(0)
        .child(div().truncate().text_size(13).font_semibold().child(d.label))
        .child(div().truncate().text_size(11).text_color(ink).child(sub)))
      .when(all > 0, el => el.child(pile)));
}

function card(s, o) {
  const { t } = o, open = s.roots.some(r => r.tree.some(x => x.d.id === o.selected));
  const edge = open ? t.foreground + "88" : s.clash ? CLASH + "66" : "#00000000";
  const count = s.roots.reduce((n, r) => n + r.tree.length, 0), key = "space-" + s.room.id, pop = o.menuFor(key);
  const at = s.site + "|" + s.room.id, g = s.room.id ? spaceGit(shared, s.room.id) : null;
  return v_flex().id("card-" + at).w_full().min_w(0).p(8).gap(2).rounded(12).bg(t.surface).shadow_sm().border_1().border_color(edge)
    .on_size_change((z, cx) => o.measured("card-" + at, z.height, cx))
    .child(h_flex().id("head-" + at).relative().gap(8).px(4).pb(4).items_center()
      .on_size_change((z, cx) => o.measured("head-" + at, z.height, cx))
      .when(Boolean(s.room.id), el => el.on_mouse_down("right", (e, cx) => { cx.stop_propagation();
        o.openMenu({ key, space: { id: s.room.id, name: s.room.name }, cwd: s.roots[0]?.d.cwd, machine: s.room.id.includes("/") ? s.room.id.split("/")[0] : "This computer" }, e, cx); }))
      .when(Boolean(pop), el => el.child(pop))
      .when(!s.room.id, el => el.tooltip("Running in herdr-core without a space, so Herdr's sidebar does not show them"))
      .child(div().flex_1().min_w(0).truncate().text_size(13).font_semibold().text_color(s.hidden ? t.muted : t.foreground).child(s.room.name))
      .when(Boolean(gitNote(g)), el => el.child(div().flex_none().text_size(11.5).text_color(t.muted).child(gitNote(g))))
      .when(s.clash > 0, el => el.child(div().text_size(11).font_semibold().text_color(CLASH).child("shared checkout")))
      .child(div().text_size(12).text_color(t.muted).child(String(count))))
    .children(s.roots.filter(r => !resting(r, o.now)).map(r => row(r, o)))
    .when(s.roots.some(r => resting(r, o.now)), el => el.child(rests(s.roots.filter(r => resting(r, o.now)), o, at)));
}

// The space's checkout as the sidebar shows it: ↑ahead ↓behind ±uncommitted, nothing when even.
function gitNote(g) {
  return g ? [g.ahead > 0 && "↑" + g.ahead, g.behind > 0 && "↓" + g.behind, g.dirty > 0 && "±" + g.dirty].filter(Boolean).join(" ") : "";
}

// Idle this long, alone (no sub-agents), it only needs to show it is still there.
const REST_MS = 30 * 60000;
const resting = (r, now) => r.tree.length === 1 && r.d.state === "idle" && Number.isFinite(r.d.since) && now - r.d.since > REST_MS;

// Resting agents as one row of faint faces; each still opens on click, and its name shows on hover.
function rests(list, o, at) {
  const { t, now } = o;
  return h_flex().id("rests-" + at).flex_wrap().gap(4).px(4).pt(4).pb(2).items_center()
    .on_size_change((z, cx) => o.measured("rests-" + at, z.height, cx))
    .children(list.map(({ d }) => {
      const on = o.selected === d.id, key = "row-" + d.id, pop = o.menuFor(key);
      return div().id("rest-" + d.id).relative().size(26).rounded_full().flex().items_center().justify_center().cursor_pointer()
        .bg(on ? t.hover : t.raised).border_1().border_color(on ? t.foreground + "88" : "#00000000")
        .when(Boolean(o.only && !o.only.has(d.id)), el => el.opacity(0.3))
        .hover(s => s.bg(t.hover))
        .tooltip(d.label + " · idle for " + elapsed(d.since))
        .on_click((_e, cx) => { cx.stop_propagation(); o.select(on ? null : d, cx); })
        .on_mouse_down("right", (e, cx) => { cx.stop_propagation();
          o.openMenu({ key, d, space: d.space, machine: d.machine, cwd: d.cwd }, e, cx); })
        .when(Boolean(pop), el => el.child(pop))
        .child(div().opacity(0.6).child(character(d, 16, now, false)));
    }))
    .child(div().pl(4).text_size(11).text_color(t.muted).child(list.length + " idle"));
}

// Rough card height, so the masonry can put a new card in the shorter stack.
const guess = (s, now) => 44 + 64 * s.roots.filter(r => !resting(r, now)).length + (s.roots.some(r => resting(r, now)) ? 34 : 0);

// One machine: its name, then its space cards; a wide column stacks them in two masonry columns.
function column(m, w, o) {
  const { t } = o, dot = m.members.some(waiting) ? signal("blocked")
    : m.members.some(d => d.state === "working") ? signal("working") : m.busy ? signal("done") : t.muted;
  const stacks = w >= CARD * 2 + 12 ? [[], []] : [[]], heights = stacks.map(() => 0);
  // A card keeps its stack while Overview is open: one growing or shrinking never moves the others.
  for (const s of m.spaces) {
    const k = m.site.id + "|" + s.room.id, was = o.placed.get(k);
    const i = was?.n === stacks.length ? was.i : heights.indexOf(Math.min(...heights));
    o.placed.set(k, { i, n: stacks.length });
    stacks[i].push(card({ ...s, site: m.site.id }, o));
    heights[i] += guess(s, o.now) + 12;
  }
  const key = "machine-" + m.site.id, pop = o.menuFor(key);
  return v_flex().flex_1().min_w(0).gap(8)
    .child(h_flex().id(key).relative().gap(8).px(4).items_center()
      .on_size_change((z, cx) => o.measured(key, z.height, cx))
      .on_mouse_down("right", (e, cx) => { cx.stop_propagation(); o.openMenu({ key, newSpace: true, machine: m.site.id, name: m.site.name }, e, cx); })
      .when(Boolean(pop), el => el.child(pop))
      .child(div().size(8).flex_none().rounded_full().bg(dot))
      .child(div().text_size(14).font_semibold().child(m.site.name))
      .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.muted).child(summary(m.members))))
    .child(health(m.members, t))
    .child(h_flex().gap(12).items_start().children(stacks.map(cards => v_flex().flex_1().min_w(0).gap(12).children(cards))));
}

// Machines drawn open; a machine an agent is handing work to opens, so the handoff has somewhere to show.
const opened = (m, o) => m.machines.filter(x => x.busy || o.quietOpen.has(x.site.id) || o.filter || x.members.some(d => o.trips.has(d.id)));

// The agents on screen in reading order, per open machine: stack by stack, each card's rows, then its idle faces.
export function readingOrder(o) {
  return opened(o.m, o).map(x => [...x.spaces].sort((a, b) => (o.placed.get(x.site.id + "|" + a.room.id)?.i ?? 0)
    - (o.placed.get(x.site.id + "|" + b.room.id)?.i ?? 0))
    .flatMap(s => [...s.roots.filter(r => !resting(r, o.now)), ...s.roots.filter(r => resting(r, o.now))].map(r => r.d)));
}

const columns = (W, n) => Math.max(1, Math.min(n || 1, Math.floor((W + GAP) / (COLUMN + GAP))));

// Where an agent's row (or its idle face's row) sits in the scroll area, from the sizes the last
// layout reported, so the keyboard can scroll it into view; null until all of them are known.
export function rowBox(o, id) {
  const open = opened(o.m, o), cols = columns(o.W, open.length), H = k => o.sizes.get(k);
  const stack = (site, s) => o.placed.get(site + "|" + s.room.id)?.i ?? 0;
  let top = 0;
  for (let l = 0; l * cols < open.length; l++) {
    for (const x of open.slice(l * cols, l * cols + cols)) {
      const site = x.site.id, s = x.spaces.find(s => s.roots.some(r => r.d.id === id));
      if (!s) continue;
      // Under the machine's name (gap 8), its 3 px bar (gap 8), the cards above it in its stack (gap 12).
      let y = top + H("machine-" + site) + 19;
      for (const p of x.spaces) { if (p === s) break; if (stack(site, p) === stack(site, s)) y += H("card-" + site + "|" + p.room.id) + 12; }
      const at = site + "|" + s.room.id, active = s.roots.filter(r => !resting(r, o.now)), hit = s.roots.find(r => r.d.id === id);
      y += 9 + H("head-" + at) + 2; // The card's border and padding, its header, then gap 2 between rows.
      let box = null;
      for (const r of active) { if (r === hit) { box = { top: y, h: H("row-" + r.d.id) }; break; } y += H("row-" + r.d.id) + 2; }
      box ??= { top: y, h: H("rests-" + at) };
      return Number.isFinite(box.top) && Number.isFinite(box.h) ? box : null;
    }
    top += H("line-" + l) + GAP;
  }
  return null;
}

export function overviewView(o) {
  const { m, t, W } = o;
  const open = opened(m, o);
  const quiet = m.machines.filter(x => !open.includes(x));
  const cols = columns(W, open.length);
  const w = (W - GAP * (cols - 1)) / cols;
  const body = v_flex().gap(GAP);
  for (let i = 0; i < open.length; i += cols) {
    const line = open.slice(i, i + cols), n = i / cols;
    body.child(h_flex().id("line-" + n).gap(GAP).items_start().on_size_change((z, cx) => o.measured("line-" + n, z.height, cx))
      .children(line.map(x => column(x, w, o)))
      .children(Array.from({ length: cols - line.length }, () => div().flex_1())));
  }
  if (!open.length && !quiet.length && !o.offline.length)
    body.child(div().p(16).text_color(t.muted).child(o.filter ? "Nothing matches this filter." : "No terminals."));
  if (quiet.length || o.offline.length) body.child(v_flex().gap(8)
    .child(div().px(4).text_size(12).text_color(t.muted).child("Quiet machines"))
    .child(h_flex().flex_wrap().gap(8)
      .children(quiet.map(x => h_flex().id("quiet-" + x.site.id).relative().h(40).px(14).gap(10).items_center().rounded(12).bg(t.surface)
        .border_1().border_color(t.border).cursor_pointer().hover(s => s.bg(t.hover))
        .on_click((_e, cx) => { cx.stop_propagation(); o.toggleQuiet(x.site.id, cx); })
        .on_mouse_down("right", (e, cx) => { cx.stop_propagation();
          o.openMenu({ key: "quiet-" + x.site.id, newSpace: true, machine: x.site.id, name: x.site.name }, e, cx); })
        .when(Boolean(o.menuFor("quiet-" + x.site.id)), el => el.child(o.menuFor("quiet-" + x.site.id)))
        .child(div().size(8).rounded_full().bg(t.muted))
        .child(div().text_size(13).font_semibold().child(x.site.name))
        .child(div().text_size(12).text_color(t.muted).child(summary(x.members)))))
      .children(o.offline.map(x => h_flex().h(40).px(14).gap(10).items_center().rounded(12).border_1().border_color(t.border)
        .text_size(13).text_color(t.muted).child((x.name ?? "This computer") + " · " + (x.layout === "loading" ? "connecting" : "offline"))))));
  return body;
}
