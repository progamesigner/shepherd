import { View, div, image } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { agents, closeOverlay, panes, props, run, spaces, terminals, theme, settings, machines } from "herdr";
import { inventorySteps, delivery, floorSize } from "./scene.js";

import { buildings, button, elapsed, mark, signal, waiting } from "./overview.js";

const cell = 174, row = 113;
const paint = { floor: "#31364a", plank: "#383e51", wall: "#263044", aisle: "#79939a", light: "#eed09b" };
const captions = { working: "Working", idle: "Idle", done: "Done", blocked: "Needs you", error: "Error", terminal: "Terminal" };
const rect = (x, y, w, h, color) => div().absolute().left(x).top(y).w(w).h(h).bg(color);
const worker = () => image("mods/shepherd-office/worker.svg");
const key = e => JSON.stringify([e.from, e.to, e.at, e.title]);

export default class Office extends View {
  init(_props, cx) {
    this.focus = cx.focus_handle();
    this.focus.focus();
    this.minute = 0;
    this.floorPage = 0;
    this.width = 720;
    this.seats = new Map();
    this.seen = new Map();
    this.selected = null;
    this.trips = new Map();
  }

  arrivals(desks, cx) {
    let latest = null;
    const next = new Map();
    for (const desk of desks.values()) {
      const event = delivery(desk, desks);
      if (!event) continue;
      const id = key(event);
      next.set(desk.id, id);
      if (!latest || event.at > latest.at) latest = event;
      if (this.ready && this.seen.get(desk.id) !== id && event.at >= this.opened) {
        const trip = { ...event, id, moving: false };
        this.trips.set(id, trip);
        cx.timer.after(50, cx => {
          if (this.trips.has(id)) { trip.moving = true; cx.notify(); }
        });
        cx.timer.after(1850, cx => {
          if (this.trips.delete(id)) cx.notify();
        });
      }
    }
    this.seen = next;
    this.ready = true;
    return latest;
  }

  snapshot(allSpaces, cx) {
    if (this.building || Date.now() < this.refreshAfter) return this.snapshotDesks;
    const terms = terminals();
    const steps = inventorySteps(allSpaces, panes(), terms, agents());
    if (terms.length < 128) {
      this.snapshotDesks = steps.next().value;
      return this.snapshotDesks;
    }
    this.building = true;
    const advance = cx => {
      const result = steps.next();
      if (!result.done) { cx.timer.after(8, advance); return; }
      this.snapshotDesks = result.value;
      this.building = false;
      this.refreshAfter = Date.now() + 3000;
      cx.timer.after(3010, cx => cx.notify());
      cx.notify();
    };
    cx.timer.after(1, advance);
    return this.snapshotDesks;
  }

  render(cx) {
    const t = theme(), allSpaces = spaces(), current = allSpaces.find(s => s.active);
    const snapshot = this.snapshot(allSpaces, cx);
    const action = (id, label, click) => button(id, label, click, t);
    const close = () => closeOverlay(props().overlay);
    const root = v_flex().size_full().min_h(0).bg(t.popover).text_color(t.foreground).track_focus(this.focus)
      .on_key_down((e, cx) => { if (e.key === "escape") { cx.stop_propagation(); close(); } });
    if (!snapshot) return root.child(div().p(16).child("Loading office…")).child(action("close", "Close", close));
    const { desks: all, sites } = snapshot;
    const site = sites.get(this.machine) ?? sites.get(current?.machine ?? "This computer") ?? sites.values().next().value;
    const roomMap = site?.rooms;
    const area = roomMap?.get(this.room) ?? roomMap?.get(current?.id) ?? roomMap?.values().next().value;
    const openRoom = (machine, id, selected, cx) => {
      this.machine = machine; this.room = id; this.selected = selected; this.reveal = selected;
      this.floorPage = 0; this.opened = 0; cx.notify();
    };
    if (this.machine !== site?.id || this.room !== area?.id) {
      this.machine = site?.id; this.room = area?.id; this.selected = null; this.floorPage = 0; this.opened = 0;
    }
    const inspect = (d,cx) => openRoom(d.machine, d.space?.id ?? "", d.id, cx);
    const room = area?.members ?? [];
    const header = h_flex().h(34).px(10).gap(8).items_center()
      .child(div().flex_1().font_semibold().child("Office"))
      .children(["blocked", "error", "working", "done", "idle", "terminal"].map(s =>
        div().text_size(11).text_color(signal(s)).child(mark(s) + " " + captions[s])))
      .child(action("office-close", "Close", close));
    root.child(header);
    root.child(buildings("machines", [...sites.values()], site?.id, (g,cx) =>
      openRoom(g.id, g.rooms.get(current?.id)?.id ?? g.rooms.keys().next().value, null, cx), inspect, true));
    root.child(buildings("spaces-" + site?.id, [...(roomMap?.values() ?? [])], area?.id, (g,cx) =>
      openRoom(site.id, g.id, null, cx), inspect, false));
    const unavailable = machines().filter(m => m.layout !== "ready");
    if (unavailable.length) root.child(div().px(10).text_size(10).text_color(t.muted)
      .child(unavailable.map(m => (m.name ?? "This computer") + " · " + m.layout).join("   ")));
    if (site?.oldest && !this.minute) {
      this.minute = 1;
      cx.timer.after(60000, cx => { this.minute = 0; cx.notify(); });
    }
    if (this.reveal) {
      this.floorPage = Math.max(0, Math.floor(room.findIndex(d => d.id === this.reveal) / floorSize));
      this.reveal = null;
    }
    const lastPage = Math.max(0, Math.ceil(room.length / floorSize) - 1);
    this.floorPage = Math.min(this.floorPage, lastPage);
    if (!this.opened || this.lastPage !== this.floorPage) {
      this.lastPage = this.floorPage; this.opened = Date.now(); this.ready = false;
      this.seats.clear(); this.trips.clear();
    }
    const desks = new Map(room.slice(this.floorPage * floorSize, (this.floorPage + 1) * floorSize).map(d => [d.id, d]));
    const groups = new Map();
    for (const d of desks.values()) {
      const id = d.tab?.id ?? "";
      if (!groups.has(id)) groups.set(id, []);
      groups.get(id).push(d);
    }
    const latest = this.arrivals(desks, cx);
    const cols = Math.max(1, Math.floor((this.width - 22) / cell));
    const pos = new Map(), floor = [];
    for (let x = 0; x < this.width; x += 180)
      floor.push(image("mods/shepherd-office/windows.svg").absolute().left(x).top(0).w(180).h(58));
    let top = 68, col = 0;
    for (const members of groups.values()) {
      const tab = members[0].tab ?? { id: "", name: "No mapped tab" };
      const slots = this.seats.get(tab.id) ?? [];
      const ids = new Set(members.map(d => d.id));
      for (let i = 0; i < slots.length; i++) if (!ids.has(slots[i])) slots[i] = null;
      for (const d of members) if (!slots.includes(d.id)) {
        const free = slots.indexOf(null);
        slots[free < 0 ? slots.length : free] = d.id;
      }
      while (slots.length && !slots[slots.length - 1]) slots.pop();
      this.seats.set(tab.id, slots);
      const span = Math.min(cols, slots.length);
      if (col && col + span > cols) { col = 0; top += 27 + row; }
      const left = 11 + col * cell;
      floor.push(rect(left, top, span * cell - 8, 21, paint.wall),
        div().absolute().left(left + 6).top(top + 2).max_w(span * cell - 20).truncate()
          .text_size(11).text_color(paint.light).child(tab.name));
      slots.forEach((id, i) => {
        if (id) pos.set(id, { x: left + i % cols * cell, y: top + 27 + Math.floor(i / cols) * row });
      });
      const rows = Math.ceil(slots.length / cols);
      for (let i = 0; i < rows; i++) floor.push(rect(left, top + 21 + i * row + 63, span * cell - 8, 2, paint.plank));
      top += (rows - 1) * row;
      col += span;
    }
    top += row + 27;
    for (const d of desks.values()) {
      const p = pos.get(d.parent), q = pos.get(d.id);
      if (!p || !q) continue;
      const a = p.x + 147, b = q.x + 5, y = p.y + 47, end = q.y + 47, lane = q.y + 2;
      floor.push(rect(p.x + 121, y, 27, 2, paint.aisle), rect(a, Math.min(y, lane), 2, Math.abs(y - lane) + 2, paint.aisle),
        rect(Math.min(a, b), lane, Math.abs(a - b) + 2, 2, paint.aisle),
        rect(b, lane, 2, end - lane + 2, paint.aisle), rect(b, end, 33, 2, paint.aisle), rect(b + 31, end - 1, 4, 4, paint.light));
    }
    for (const d of desks.values()) {
      const p = pos.get(d.id), state = captions[d.state] ?? d.state;
      const color = signal(d.state);
      const team = snapshot.helpers.get(d.id);
      floor.push(v_flex().id("desk-" + d.id).absolute().left(p.x + 12).top(p.y + 5).w(136).h(101)
        .items_center().rounded(5).cursor_pointer().hover(s => s.bg("#40465b"))
        .when(waiting(d), el => el.border_1().border_color(color))
        .when(this.selected === d.id, el => el.bg("#414c60"))
        .accessibility_label(d.name + ", " + state).tooltip(d.activity || d.name)
        .on_click((_e, cx) => { this.selected = d.id; cx.notify(); })
        .child(div().relative().w(100).h(53)
          .child(image("mods/shepherd-office/station.svg").absolute().left(0).top(2).w(100).h(54))
          .child(worker().id("worker-" + d.id).absolute().left(19).top(10).w(25).h(29)
            .when(d.state === "working", el => el.loop("top", { from: 9, to: 12, period: 480 })))
          .when(Number.isFinite(d.progress), el => el.child(rect(58,23,Math.max(1,Math.min(100,d.progress)*0.22),2,"#8ff2c8")))
          .when(Boolean(team?.oldest), el => el.child(div().id("helper-alert-" + d.id).absolute().right(0).top(0)
            .bg("#ffce85").text_color("#332531").px(3).text_size(10).child("↳ !")
            .tooltip("Helper needs attention · " + team.oldest.name)
            .on_click((_e,cx) => { cx.stop_propagation(); inspect(team.oldest,cx); })))
          .when(waiting(d), el => el.child(div().absolute().left(8).top(0).px(3).bg(color).text_color("#291f29").font_bold().child(mark(d.state))))
          .when(d.state === "done", el => el.child(div().absolute().left(12).top(0).text_color("#b4dbaf").child("✓")))
          .when(d.state === "idle", el => el.child(div().absolute().left(12).top(0).text_size(9).text_color("#b4c2d8").child("z"))))
        .child(div().max_w(132).truncate().text_color("#f3e9d6").text_size(12).font_semibold().child(d.name))
        .child(div().text_size(11).text_color(d.state === "idle" ? "#b9c5cb" : color).child(waiting(d) ? [d.kind || state, elapsed(d.since)].filter(Boolean).join(" · ") : state))
        .child(div().max_w(132).truncate().text_size(10).text_color("#cad4db").child(d.activity)));
    }
    for (const trip of this.trips.values()) {
      const start = pos.get(trip.from), end = pos.get(trip.to);
      if (!start || !end) continue;
      const at = trip.moving ? end : start;
      floor.push(h_flex().id("delivery-" + trip.id).absolute().left(at.x + 45).top(at.y + 50)
        .transition("left", 1150).transition("top", 1150).items_center()
        .child(worker().w(23).h(28)).child(div().px(4).bg(paint.light).text_color(paint.wall).text_size(12).child("✉")));
    }
    const selected = desks.get(this.selected);
    const transfer = selected && delivery(selected, all);
    const parent = selected && all.get(selected.parent);
    const sender = transfer && all.get(transfer.from);
    const detail = selected ? [captions[selected.state] ?? selected.state, selected.activity, Number.isFinite(selected.progress) && selected.progress + "%", selected.branch,
      selected.thinking && "Thinking mode enabled"]
      .filter(Boolean).join("   ·   ") : "";
    return root
      .when(lastPage > 0, el => el.child(h_flex().px(14).items_center().gap(8)
        .child(div().flex_1().text_size(12).child(room.length + " desks · " + (this.floorPage * floorSize + 1) + "–" + Math.min(room.length, (this.floorPage + 1) * floorSize)))
        .when(this.floorPage > 0, row => row.child(action("floor-prev", "←", (_e,cx) => { this.floorPage--; cx.notify(); })))
        .when(this.floorPage < lastPage, row => row.child(action("floor-next", "→", (_e,cx) => { this.floorPage++; cx.notify(); })))))
      .child(div().id("office-floor").flex_1().min_h(0).bg(paint.floor).overflow_y_scrollbar()
        .on_size_change(({ width }, cx) => { const logical = Math.round(width / settings().zoom); if (logical > 0 && this.width !== logical) { this.width = logical; cx.notify(); } })
        .child(div().relative().w_full().h(top).overflow_hidden().children(floor)
          .when(!desks.size, el => el.child(div().absolute().left(16).top(72).text_color("#d5dbdd").child("No terminals in this space.")))))
      .child(v_flex().px(14).py(8).gap(3)
        .child(h_flex().gap(8).items_center().child(div().flex_1().truncate().font_semibold().text_size(13)
          .child(selected?.name ?? "Select a desk"))
          .when(Boolean(selected), el => el.child(action("office-focus", "Go to terminal", () => {
            close(); run(selected.pane ? "pane.focus" : "agent.focus", { terminal: selected.id });
          }))))
        .when(Boolean(parent || sender), el => el.child(h_flex().gap(6)
          .when(Boolean(parent), line => line.child(action("inspect-parent", "Parent · " + parent.name, (_e,cx) => inspect(parent,cx))))
          .when(Boolean(sender), line => line.child(action("inspect-sender", "From " + sender.name + " · " + transfer.title, (_e,cx) => inspect(sender,cx))))))
        .when(Boolean(detail), el => el.child(div().text_size(12).text_color(t.muted).child(detail)))
        .when(Boolean(latest), el => el.child(div().text_size(12).truncate().text_color(t.muted)
          .child(desks.get(latest.from).name + " → " + desks.get(latest.to).name + "   ·   " + latest.title))));
  }
}
