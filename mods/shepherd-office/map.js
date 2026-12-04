import { div } from "gpui-kit";
import { v_flex } from "gpui-base";
import { CLASH, badge, byUrgency, character, checkout, collisions, elapsed, landmark, mark, signal, stuck, title, waiting } from "./overview.js";

const desc = (a, b) => b.weight - a.weight;
const INK = "#291f29";

// Splits a rectangle by weight, alternating along the longer side.
function treemap(items, x, y, w, h, out = []) {
  if (!items.length) return out;
  if (items.length === 1) { out.push({ item: items[0], x, y, w, h }); return out; }
  const total = items.reduce((s, i) => s + i.weight, 0);
  let acc = items[0].weight, k = 1;
  while (k < items.length - 1 && acc + items[k].weight <= total / 2) acc += items[k++].weight;
  const f = acc / total;
  if (w >= h) {
    const wa = Math.round(w * f);
    treemap(items.slice(0, k), x, y, wa, h, out); treemap(items.slice(k), x + wa, y, w - wa, h, out);
  } else {
    const ha = Math.round(h * f);
    treemap(items.slice(0, k), x, y, w, ha, out); treemap(items.slice(k), x, y + ha, w, h - ha, out);
  }
  return out;
}

// Desks are 4:1 cards while they fit, so a few agents show names; many shrink to squares.
function fit(n, w, h) {
  for (let s = 52; s > 6; s--) {
    const cw = s >= 24 && s * 4 <= w ? s * 4 : s, cols = Math.max(1, Math.floor(w / cw));
    if (Math.ceil(n / cols) * s <= h) return { s, cw, cols, room: n };
  }
  const cols = Math.max(1, Math.floor(w / 6));
  return { s: 6, cw: 6, cols, room: cols * Math.max(0, Math.floor(h / 6)) };
}

// Where every machine, space and desk sits; the dialog uses it for popovers and couriers.
export function layout(sites, offline, W, H) {
  const blocks = [...[...sites.values()].filter(s => s.total).map(site => ({ weight: site.total + 6, site })),
    ...offline.map(m => ({ weight: 3, offline: m }))].sort(desc);
  const machines = [], rooms = [], cells = new Map();
  for (const m of treemap(blocks, 0, 0, W, H)) {
    machines.push(m);
    if (!m.item.site) continue;
    const list = [...m.item.site.rooms.values()].filter(r => r.members.length)
      .map(room => ({ weight: room.members.length + 4, room })).sort(desc);
    for (const r of treemap(list, m.x + 6, m.y + 28, m.w - 12, m.h - 34)) {
      const x = r.x + 2, y = r.y + 2, w = r.w - 4, h = r.h - 4, room = r.item.room;
      const clash = collisions(room.members);
      const members = [...room.members].sort((a, b) => (checkout(a) || "~").localeCompare(checkout(b) || "~") || byUrgency(a, b));
      const grid = fit(members.length, w - 10, h - 30);
      rooms.push({ x, y, w, h, room, machine: m.item.site.id, clash, hidden: Math.max(0, members.length - grid.room) });
      if (w < 30 || h < 30) continue;
      members.slice(0, grid.room).forEach((d, i) => cells.set(d.id, { desk: d, clash: clash.has(d.id),
        x: x + 5 + (i % grid.cols) * grid.cw, y: y + 26 + Math.floor(i / grid.cols) * grid.s, w: grid.cw - 3, h: grid.s - 3 }));
    }
  }
  return { machines, rooms, cells };
}

function cell(c, o) {
  const { desk: d, x, y, w, h } = c, { now, selected, select, t } = o, color = signal(d.state), card = w > h + 3;
  const long = stuck(d, now), on = selected === d.id;
  const tip = d.label + " · " + d.state + (Number.isFinite(d.since) ? " " + elapsed(d.since) : "")
    + (c.clash ? "\nShares a checkout with another working agent" : "") + (long ? "\nWorking 45m+ with no state change" : "");
  const el = div().id("cell-" + d.id).absolute().left(x).top(y).w(w).h(h).cursor_pointer().tooltip(tip)
    .on_click((_e, cx) => { cx.stop_propagation(); select(d, cx); });
  if (!card) return el.bg(color).flex().items_center().justify_center()
    .when(d.state === "terminal" || d.state === "idle", e => e.opacity(0.55))
    .when(waiting(d), e => e.loop("opacity", { from: 0.35, to: 1, period: 900 }))
    .when(c.clash || long, e => e.border_2().border_color(c.clash ? CLASH : signal("blocked")))
    .when(on, e => e.border_2().border_color(t.foreground))
    .when(h >= 13, e => e.child(div().text_size(Math.round(h * 0.55)).text_color(INK).child(mark(d.state))));
  const sub = waiting(d) ? d.state + " · " + elapsed(d.since) : d.activity || d.state;
  return el.bg(on ? t.selected : t.raised).rounded(4).border_l_4().border_color(color).pl(4).pr(6).gap(6).flex().items_center()
    .when(c.clash, e => e.border_2().border_l_4().border_color(CLASH))
    .when(d.state === "terminal" || d.state === "idle", e => e.opacity(0.75))
    .child(character(d, h - 8, now))
    .child(v_flex().flex_1().min_w(0)
      .child(div().truncate().text_size(11).font_semibold().text_color(t.foreground).child(d.label))
      .when(h >= 30, e => e.child(div().truncate().text_size(10)
        .text_color(waiting(d) ? color : t.muted).child(sub))));
}

export function mapView(o) {
  const { map, t } = o, els = [];
  for (const m of map.machines) {
    const site = m.item.site, x = m.x + 2, y = m.y + 2, w = m.w - 4, h = m.h - 4;
    if (!site) {
      els.push(div().absolute().left(x).top(y).w(w).h(h).rounded(6).bg(t.canvas).border_1().border_color(t.border).p(6)
        .child(title(landmark(true, true), m.item.offline.name ?? "This computer", [], m.item.offline.layout, t, true)));
      continue;
    }
    const wait = (site.counts.blocked ?? 0) + (site.counts.error ?? 0);
    const clash = map.rooms.filter(r => r.machine === site.id).flatMap(r => [...r.clash]);
    els.push(div().absolute().left(x).top(y).w(w).h(h).rounded(6).bg(t.canvas).border_1().border_color(wait ? signal("blocked") : t.border));
    els.push(div().absolute().left(x + 6).top(y + 4).w(w - 14).child(title(landmark(true), site.name, [
      wait && badge("wait-" + site.id, "! " + wait, signal("blocked"), "Open the longest wait", (_e, cx) => o.select(site.oldest, cx)),
      clash.length && badge("clash-" + site.id, "⚠ " + clash.length, CLASH, "Agents sharing a checkout",
        (_e, cx) => o.select(map.cells.get(clash[0])?.desk, cx)),
    ].filter(Boolean), String(site.total), t)));
  }
  for (const r of map.rooms) {
    const { room, x, y, w, h } = r, wait = (room.counts.blocked ?? 0) + (room.counts.error ?? 0), key = r.machine + "|" + room.id;
    els.push(div().absolute().left(x).top(y).w(w).h(h).rounded(4).bg(t.surface).border_1().border_color(t.border)
      .child(div().id("room-" + key).w_full().h(22).px(5).flex().items_center()
        .when(!room.id, el => el.tooltip("Running in herdr-core without a space, so Herdr's sidebar does not show them"))
        .child(div().flex_1().min_w(0).child(title(landmark(false), room.name, [
        wait && badge("wait-" + key, "! " + wait, signal("blocked"), "Open the longest wait", (_e, cx) => o.select(room.oldest, cx)),
        r.clash.size && badge("clash-" + key, "⚠ " + r.clash.size, CLASH, "Agents sharing a checkout",
          (_e, cx) => o.select(map.cells.get([...r.clash][0])?.desk, cx)),
      ].filter(Boolean), r.hidden ? room.members.length + " · " + r.hidden + " hidden" : String(room.members.length), t)))));
  }
  for (const c of map.cells.values()) els.push(cell(c, o));
  if (!map.machines.length) els.push(div().absolute().left(16).top(16).text_color(t.muted).child("No terminals."));
  return els;
}
