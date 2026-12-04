import { View, div, image } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { agents, closeOverlay, panes, props, run, spaces, terminals, theme, settings } from "herdr";
import { office, delivery } from "./scene.js";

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

  render(cx) {
    const t = theme(), space = spaces().find(s => s.active);
    if (this.space !== space?.id || !this.opened) {
      this.space = space?.id; this.opened = Date.now(); this.ready = false;
      this.seats.clear(); this.trips.clear(); this.selected = null;
    }
    const desks = office(space, panes(), terminals(), agents());
    const latest = this.arrivals(desks, cx);
    const cols = Math.max(1, Math.floor((this.width - 22) / cell));
    const pos = new Map(), floor = [];
    for (let x = 0; x < this.width; x += 180)
      floor.push(image("mods/shepherd-office/windows.svg").absolute().left(x).top(0).w(180).h(58));
    let top = 68, col = 0;
    for (const tab of space?.tabs ?? []) {
      const members = [...desks.values()].filter(d => d.tab.id === tab.id);
      if (!members.length) { this.seats.delete(tab.id); continue; }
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
      const color = t[d.state] ?? t.muted;
      floor.push(v_flex().id("desk-" + d.id).absolute().left(p.x + 12).top(p.y + 5).w(136).h(101)
        .items_center().rounded(5).cursor_pointer().hover(s => s.bg("#40465b"))
        .when(this.selected === d.id, el => el.bg("#414c60"))
        .accessibility_label(d.name + ", " + state).tooltip(d.activity || d.name)
        .on_click((_e, cx) => { this.selected = d.id; cx.notify(); })
        .child(div().relative().w(100).h(53)
          .child(image("mods/shepherd-office/station.svg").absolute().left(0).top(2).w(100).h(54))
          .child(worker().id("worker-" + d.id).absolute().left(19).top(10).w(25).h(29)
            .when(d.state === "working", el => el.loop("top", { from: 9, to: 12, period: 480 })))
          .when(d.state === "blocked", el => el.child(div().absolute().left(10).top(1).text_color(paint.light).font_bold().child("!")))
          .when(d.state === "done", el => el.child(div().absolute().left(12).top(0).text_color("#b4dbaf").child("✓")))
          .when(d.state === "idle", el => el.child(div().absolute().left(12).top(0).text_size(9).text_color("#b4c2d8").child("z"))))
        .child(div().max_w(132).truncate().text_color("#f3e9d6").text_size(12).font_semibold().child(d.name))
        .child(div().text_size(11).text_color(d.state === "idle" ? "#b9c5cb" : color).child(state))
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
    const detail = selected ? [captions[selected.state] ?? selected.state, selected.activity, Number.isFinite(selected.progress) && selected.progress + "%", selected.branch,
      selected.thinking && "Thinking mode enabled", desks.has(selected.parent) && ("Parent · " + desks.get(selected.parent).name)]
      .filter(Boolean).join("   ·   ") : "";
    const close = () => closeOverlay(props().overlay);
    const action = (id, label, click) => div().id(id).px(10).py(4).rounded(5).cursor_pointer().bg(t.raised)
      .hover(s => s.bg(t.hover)).text_size(12).on_click(click).child(label);
    return v_flex().size_full().min_h(0).bg(t.popover).text_color(t.foreground).track_focus(this.focus)
      .on_key_down((e, cx) => { if (e.key === "escape") { cx.stop_propagation(); close(); } })
      .child(h_flex().h(43).px(14).gap(9).items_center().child(div().font_semibold().child("Office"))
        .child(div().flex_1().truncate().text_size(12).text_color(t.muted).child(space?.name ?? ""))
        .child(action("office-close", "Close", close)))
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
        .when(Boolean(detail), el => el.child(div().text_size(12).text_color(t.muted).child(detail)))
        .when(Boolean(latest), el => el.child(div().text_size(12).truncate().text_color(t.muted)
          .child(desks.get(latest.from).name + " → " + desks.get(latest.to).name + "   ·   " + latest.title))));
  }
}
