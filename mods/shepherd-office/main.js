import { View, div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { agents, closeOverlay, machines, panes, props, run, settings, spaces, terminals, theme, window } from "herdr";
import { delivery, inventorySteps } from "./scene.js";
import { CLASH, button, character, elapsed, signal, stuck, waiting, where } from "./overview.js";
import { layout, mapView } from "./map.js";

const PW = 320, PH = 190;
const key = e => JSON.stringify([e.from, e.to, e.at, e.title]);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

export default class Office extends View {
  init(_props, cx) {
    this.focus = cx.focus_handle();
    this.focus.focus();
    this.size = { width: 900, height: 560 };
    this.selected = null;
    this.seen = new Map();
    this.trips = new Map();
    this.opened = Date.now();
    // Waits are shown in minutes.
    cx.timer.every(60000, cx => { if (window()?.visible) cx.notify(); });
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

  // A handoff that arrives while the map is open sends a courier from sender to recipient.
  arrivals(desks, cx) {
    const next = new Map();
    for (const desk of desks.values()) {
      const event = delivery(desk, desks);
      if (!event) continue;
      const id = key(event);
      next.set(desk.id, id);
      if (this.ready && this.seen.get(desk.id) !== id && event.at >= this.opened) {
        const trip = { ...event, id, moving: false };
        this.trips.set(id, trip);
        cx.timer.after(50, cx => { if (this.trips.has(id)) { trip.moving = true; cx.notify(); } });
        cx.timer.after(1850, cx => { if (this.trips.delete(id)) cx.notify(); });
      }
    }
    this.seen = next;
    this.ready = true;
  }

  go(d, close) {
    close();
    run(d.pane ? "pane.focus" : "agent.focus", { terminal: d.id });
  }

  // A terminal without a pane gets one in a new tab, so Go has somewhere to land.
  keep(d, close) {
    close();
    run("terminal.keep", { terminal: d.id });
  }

  peek(d, close) {
    close();
    run("terminal.peek", { terminal: d.id });
  }

  keys(e, cx, close) {
    const d = this.snapshotDesks?.desks.get(this.selected);
    if (e.key === "escape") {
      cx.stop_propagation();
      if (d) { this.selected = null; cx.notify(); } else close();
    } else if (d && e.key === "enter") this.go(d, close);
    else if (d && e.key === "p") this.peek(d, close);
  }

  popover(d, c, desks, close, t) {
    const { width: W, height: H } = this.size, color = signal(d.state), parent = desks.get(d.parent);
    const x = clamp(c.x + c.w + PW + 8 <= W ? c.x + c.w + 6 : c.x - PW - 6, 4, W - PW - 4);
    const y = clamp(c.y, 4, H - PH - 4);
    const status = d.state + (Number.isFinite(d.since) ? " · " + elapsed(d.since) : "");
    const note = (text, ink) => div().text_size(11).text_color(ink).child(text);
    return v_flex().id("popover").absolute().left(x).top(y).w(PW).p(10).gap(5).rounded(6).bg(t.popover)
      .border_1().border_color(color).on_click((_e, cx) => cx.stop_propagation())
      .child(h_flex().gap(8).items_center().child(character(d, 30, Date.now()))
        .child(div().flex_1().min_w(0).truncate().text_size(13).font_semibold().child(d.label))
        .child(div().px(4).rounded(3).bg(color).text_color("#291f29").text_size(10).font_semibold().child(status)))
      .child(div().truncate().text_size(10).text_color(t.muted).child(where(d)))
      .when(Boolean(d.activity), el => el.child(div().text_size(11).child(d.activity)))
      .child(div().truncate().text_size(10).text_color(t.muted)
        .child([d.model, d.branch, d.cwd].filter(Boolean).join("  ·  ")))
      .when(c.clash, el => el.child(note("⚠ Another working agent shares this checkout", CLASH)))
      .when(stuck(d, Date.now()), el => el.child(note("⏳ Working 45m+ with no state change", signal("blocked"))))
      .child(h_flex().pt(3).gap(6)
        .child(d.pane ? button("pop-go", "Go to terminal", () => this.go(d, close), t)
          : button("pop-keep", "Open in tab", () => this.keep(d, close), t))
        .child(button("pop-peek", "Peek", () => this.peek(d, close), t))
        // Ending a terminal cannot be undone, so the first click only asks.
        .child(this.ending === d.id
          ? button("pop-kill", "Confirm end", () => { this.ending = null; run("terminal.kill", { terminal: d.id }); }, t).text_color(CLASH)
          : button("pop-end", "End", (_e, cx) => { this.ending = d.id; cx.notify(); }, t))
        .when(Boolean(parent), el => el.child(button("pop-parent", "Parent · " + parent.label,
          (_e, cx) => { this.selected = parent.id; cx.notify(); }, t))));
  }

  render(cx) {
    const t = theme(), close = () => closeOverlay(props().overlay);
    const snapshot = this.snapshot(spaces(), cx);
    const root = v_flex().size_full().min_h(0).bg(t.popover).text_color(t.foreground).track_focus(this.focus)
      .on_key_down((e, cx) => this.keys(e, cx, close));
    const all = snapshot ? [...snapshot.desks.values()] : [];
    const wait = all.filter(waiting).length, working = all.filter(d => d.state === "working").length;
    root.child(h_flex().h(34).px(10).gap(8).items_center()
      .child(div().font_semibold().child("Office"))
      .child(div().flex_1().text_size(11).text_color(t.muted)
        .child(snapshot ? [all.length + " terminals", working + " working", wait && wait + " need you"].filter(Boolean).join(" · ") : ""))
      .child(button("office-close", "Close", close, t)));
    if (!snapshot) return root.child(div().p(16).text_color(t.muted).child("Loading office…"));
    const { desks, sites } = snapshot;
    this.arrivals(desks, cx);
    const now = Date.now(), offline = machines().filter(m => m.layout !== "ready");
    const map = layout(sites, offline, this.size.width, this.size.height);
    const select = (d, cx) => { if (d) { this.selected = d.id; cx.notify(); } };
    const els = mapView({ map, now, t, selected: this.selected, select });
    for (const trip of this.trips.values()) {
      const a = map.cells.get(trip.from), b = map.cells.get(trip.to), at = trip.moving ? b : a;
      if (!a || !b) continue;
      els.push(h_flex().id("delivery-" + trip.id).absolute().left(at.x + 8).top(at.y + at.h / 2 - 14)
        .transition("left", 1150).transition("top", 1150).items_center().gap(2).tooltip(trip.title)
        .child(character(a.desk, 28, now))
        .child(div().px(4).rounded(2).bg("#eed09b").text_color("#263044").text_size(12).child("✉")));
    }
    if (this.ending !== this.selected) this.ending = null;
    const d = desks.get(this.selected), c = map.cells.get(this.selected);
    if (d && c) els.push(this.popover(d, c, desks, close, t));
    return root.child(div().id("office-map").relative().flex_1().min_h(0).mx(8).mb(8).overflow_hidden()
      .on_click((_e, cx) => { if (this.selected) { this.selected = null; cx.notify(); } })
      .on_size_change(({ width, height }, cx) => {
        const zoom = settings().zoom, size = { width: Math.round(width / zoom), height: Math.round(height / zoom) };
        if (size.width > 0 && (size.width !== this.size.width || size.height !== this.size.height)) { this.size = size; cx.notify(); }
      })
      .children(els));
  }
}
