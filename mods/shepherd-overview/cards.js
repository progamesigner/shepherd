import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { CLASH, byUrgency, character, collisions, elapsed, signal, stuck, waiting } from "./overview.js";

const COLUMN = 360, CARD = 300, GAP = 16;
const BUSY = new Set(["working", "blocked", "error", "done"]);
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

function weight(desks, clash) {
  let w = 0;
  for (const d of desks) w += waiting(d) ? 1000 : clash.has(d.id) ? 100 : d.state === "working" ? 10 : d.state === "done" ? 1 : 0;
  return w;
}

// Machines, their spaces and the agents to draw, filtered and ordered by what needs attention.
export function model(snapshot, filter) {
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
      roots.sort((a, b) => weight(b.tree.map(x => x.d), clash) - weight(a.tree.map(x => x.d), clash) || byUrgency(a.d, b.d));
      const members = roots.flatMap(r => r.tree.map(x => x.d));
      spaces.push({ room, roots, clash: members.filter(d => clash.has(d.id)).length, hidden: !room.id,
        weight: room.id ? weight(members, clash) : -1 });
    }
    if (!spaces.length) continue;
    spaces.sort((a, b) => b.weight - a.weight);
    const members = spaces.flatMap(s => s.roots.flatMap(r => r.tree.map(x => x.d)));
    machines.push({ site, spaces, members, busy: members.some(d => BUSY.has(d.state)), weight: weight(members, clash) });
  }
  machines.sort((a, b) => b.weight - a.weight || b.members.length - a.members.length);
  return { machines, clash, counts, total: all.length };
}

function summary(members) {
  const n = s => members.filter(d => d.state === s).length;
  const wait = members.filter(waiting).length, work = n("working"), done = n("done");
  return [members.length + " terminals", work && work + " working", wait && wait + " need you", done && done + " done"].filter(Boolean).join(" · ");
}

function row(r, o) {
  const { d, tree } = r, { t, now } = o, kids = tree.slice(1), on = o.selected === d.id;
  const ring = o.m.clash.has(d.id) ? CLASH : BUSY.has(d.state) ? signal(d.state) : t.border;
  const trip = o.trips.get(d.id), long = stuck(d, now);
  const sub = trip ? "✉ " + trip.title : waiting(d) ? words[d.state] + " · " + elapsed(d.since)
    : (d.activity || words[d.state] || d.state) + (long ? " · no change for " + elapsed(d.since) : "");
  const ink = trip ? "#eed09b" : waiting(d) || d.state === "working" || d.state === "done" ? signal(d.state) : t.muted;
  const pile = h_flex().pl(6).flex_none().items_center()
    .children(kids.slice(0, 4).map(({ d: k }) => div().size(22).ml(-6).rounded_full().border_2().border_color(t.surface).bg(t.raised)
      .flex().items_center().justify_center().child(character(k, 13, now))))
    .when(kids.length > 4, el => el.child(div().pl(4).text_size(11).text_color(t.muted).child("+" + (kids.length - 4))));
  return v_flex().rounded(10).when(on, el => el.bg(t.hover))
    .child(h_flex().id("row-" + d.id).gap(10).px(8).py(6).items_center().rounded(10).cursor_pointer()
      .when(!on, el => el.hover(s => s.bg(t.hover)))
      .tooltip(d.label + " · " + (words[d.state] ?? d.state) + (o.m.clash.has(d.id) ? "\nShares a checkout with another working agent" : ""))
      .on_click((_e, cx) => { cx.stop_propagation(); o.select(on ? null : d, cx); })
      .child(div().size(36).flex_none().rounded_full().border_2().border_color(ring).bg(t.raised)
        .flex().items_center().justify_center().child(character(d, 22, now)))
      .child(v_flex().flex_1().min_w(0)
        .child(div().truncate().text_size(13).font_semibold().child(d.label))
        .child(div().truncate().text_size(11).text_color(ink).child(sub)))
      .when(kids.length > 0, el => el.child(pile)))
    .when(on, el => el.child(o.expanded(d, kids)));
}

function card(s, o) {
  const { t } = o, edge = s.clash ? CLASH + "66" : t.border;
  const count = s.roots.reduce((n, r) => n + r.tree.length, 0);
  return v_flex().flex_1().min_w(0).p(10).gap(2).rounded(14).bg(t.surface).border_1().border_color(edge)
    .child(h_flex().gap(8).px(4).pb(4).items_center()
      .when(!s.room.id, el => el.tooltip("Running in herdr-core without a space, so Herdr's sidebar does not show them"))
      .child(div().flex_1().min_w(0).truncate().text_size(13).font_semibold().text_color(s.hidden ? t.muted : t.foreground).child(s.room.name))
      .when(s.clash > 0, el => el.child(div().text_size(11).font_semibold().text_color(CLASH).child("shared checkout")))
      .child(div().text_size(12).text_color(t.muted).child(String(count))))
    .children(s.roots.map(r => row(r, o)));
}

// One machine: its name, then its space cards; wide columns pair narrow cards side by side.
function column(m, w, o) {
  const { t } = o, pair = w >= CARD * 2 + 12, dot = m.members.some(waiting) ? signal("blocked")
    : m.members.some(d => d.state === "working") ? signal("working") : m.busy ? signal("done") : t.muted;
  const lines = [];
  let held = null;
  for (const s of m.spaces) {
    const wide = pair && (s.roots.some(r => r.tree.some(x => x.d.id === o.selected)) || s.roots.length >= 5);
    if (!pair || wide) {
      if (held) { lines.push(h_flex().gap(12).items_start().child(card(held, o)).child(div().flex_1())); held = null; }
      lines.push(card(s, o));
    } else if (held) { lines.push(h_flex().gap(12).items_start().child(card(held, o)).child(card(s, o))); held = null; }
    else held = s;
  }
  if (held) lines.push(h_flex().gap(12).items_start().child(card(held, o)).child(div().flex_1()));
  return v_flex().flex_1().min_w(0).gap(10)
    .child(h_flex().gap(8).px(4).items_center()
      .child(div().size(8).flex_none().rounded_full().bg(dot))
      .child(div().text_size(14).font_semibold().child(m.site.name))
      .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.muted).child(summary(m.members))))
    .children(lines);
}

export function overviewView(o) {
  const { m, t, W } = o;
  const open = m.machines.filter(x => x.busy || o.quietOpen.has(x.site.id) || o.filter);
  const quiet = m.machines.filter(x => !open.includes(x));
  const cols = Math.max(1, Math.min(open.length || 1, Math.floor((W + GAP) / (COLUMN + GAP))));
  const w = (W - GAP * (cols - 1)) / cols;
  const body = v_flex().gap(GAP);
  for (let i = 0; i < open.length; i += cols) {
    const line = open.slice(i, i + cols);
    body.child(h_flex().gap(GAP).items_start().children(line.map(x => column(x, w, o)))
      .children(Array.from({ length: cols - line.length }, () => div().flex_1())));
  }
  if (!open.length && !quiet.length && !o.offline.length)
    body.child(div().p(16).text_color(t.muted).child(o.filter ? "Nothing matches this filter." : "No terminals."));
  if (quiet.length || o.offline.length) body.child(v_flex().gap(8)
    .child(div().px(4).text_size(12).text_color(t.muted).child("Quiet machines"))
    .child(h_flex().flex_wrap().gap(8)
      .children(quiet.map(x => h_flex().id("quiet-" + x.site.id).h(40).px(14).gap(10).items_center().rounded(12).bg(t.surface)
        .border_1().border_color(t.border).cursor_pointer().hover(s => s.bg(t.hover))
        .on_click((_e, cx) => { cx.stop_propagation(); o.toggleQuiet(x.site.id, cx); })
        .child(div().size(8).rounded_full().bg(t.muted))
        .child(div().text_size(13).font_semibold().child(x.site.name))
        .child(div().text_size(12).text_color(t.muted).child(summary(x.members)))))
      .children(o.offline.map(x => h_flex().h(40).px(14).gap(10).items_center().rounded(12).border_1().border_color(t.border)
        .text_size(13).text_color(t.muted).child((x.name ?? "This computer") + " · " + (x.layout === "loading" ? "connecting" : "offline"))))));
  return body;
}
