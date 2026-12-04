import { div } from "gpui-kit";
import { h_flex, v_flex, Input, InputState } from "gpui-base";
import { machines } from "herdr";
import { queue, listSize } from "./scene.js";

export function button(id, label, click, t, active = false) {
  return div().id(id).px(9).py(4).rounded(5).cursor_pointer().bg(active ? t.selected : t.raised)
    .hover(s => s.bg(t.hover)).text_size(12).accessibility_label(label).on_click(click).child(label);
}

function age(since) {
  if (!Number.isFinite(since)) return "";
  const minutes = Math.max(0, Math.floor((Date.now() - since) / 60000));
  if (minutes < 1) return "<1m";
  return minutes < 60 ? minutes + "m" : Math.floor(minutes / 60) + "h " + minutes % 60 + "m";
}

export class Overview {
  constructor() {
    this.page = 0;
    this.locations = false;
    this.location = null;
    this.filter = "all";
    this.search = InputState.new({ placeholder: "Search task, machine, space, branch or terminal" });
    this.search.on("change", (_e, cx) => { this.page = 0; cx.notify(); });
  }

  render(desks, t, inspect) {
    const scoped = this.location ? [...desks.values()].filter(d =>
      d.machine === this.location.machine && d.space?.id === this.location.space?.id) : desks;
    const { rows, counts } = queue(scoped, this.filter, this.search.value());
    const groups = new Map();
    if (this.locations) for (const d of rows) {
      const id = d.space?.id ?? ("unmapped:" + d.machine);
      const group = groups.get(id) ?? { id, machine: d.machine, space: d.space, total: 0, waiting: 0, working: 0 };
      group.total++;
      if (d.state === "blocked" || d.state === "error") group.waiting++;
      if (d.state === "working") group.working++;
      groups.set(id, group);
    }
    const entries = this.locations ? [...groups.values()].sort((a,b) => b.waiting - a.waiting || b.working - a.working || b.total - a.total || a.id.localeCompare(b.id)) : rows;
    const end = Math.max(0, Math.ceil(entries.length / listSize) - 1);
    this.page = Math.min(this.page, end);
    const offset = this.page * listSize;
    const filters = { all: "All", attention: "Needs attention", working: "Working", done: "Done", idle: "Idle", terminal: "Terminals" };
    const machineList = machines();
    const missing = machineList.filter(m => m.layout !== "ready");
    const line = d => {
      const where = [d.machine, d.space?.name ?? "No mapped space", d.tab?.name].filter(Boolean).join(" / ");
      const state = d.state === "blocked" ? d.kind || "Needs you" : d.state;
      return h_flex().id("fleet-" + d.id).h(49).flex_none().items_center().gap(10).px(10).rounded(5)
        .hover(s => s.bg(t.hover)).cursor_pointer().on_click((_e,cx) => inspect(d,cx))
        .child(v_flex().w(100).flex_none().child(div().truncate().text_size(12).text_color(t[d.state] ?? t.muted).child(state))
          .child(div().text_size(11).text_color(t.dim).child(age(d.since))))
        .child(v_flex().flex_1().min_w(0).child(div().truncate().text_size(13).font_semibold().child(d.activity || d.name))
          .child(div().truncate().text_size(11).text_color(t.muted).child(d.name + "   ·   " + where)))
        .child(div().text_size(12).text_color(t.muted).child("›"));
    };
    const locationRow = g => h_flex().id("place-" + g.id).h(42).px(10).gap(12).items_center().cursor_pointer()
      .hover(s => s.bg(t.hover)).on_click((_e,cx) => { this.location = g; this.locations = false; this.page = 0; cx.notify(); })
      .child(div().flex_1().truncate().text_size(13).child(g.machine + " / " + (g.space?.name ?? "No mapped space")))
      .child(div().text_size(12).text_color(g.waiting ? t.blocked : t.muted).child(g.waiting + " need attention"))
      .child(div().text_size(12).text_color(t.muted).child(g.working + " working · " + g.total + " total"));
    return v_flex().flex_1().min_h(0).px(14).py(8).gap(7)
      .child(h_flex().gap(6).items_center()
        .child(Input.new(this.search).flex_1().min_w(0).h(32).px(8).rounded(6).border_1().border_color(t.border).bg(t.background))
        .child(button("by-location", this.locations ? "Show terminals" : "By location", (_e,cx) => {
          this.locations = !this.locations; this.location = null; this.page = 0; cx.notify();
        }, t, this.locations)))
      .when(Boolean(this.location), el => el.child(button("clear-location",
        (this.location?.machine ?? "") + " / " + (this.location?.space?.name ?? "No mapped space") + "   ×",
        (_e,cx) => { this.location = null; this.page = 0; cx.notify(); }, t)))
      .child(h_flex().gap(4).children(Object.entries(filters).map(([id, label]) =>
        button("filter-" + id, label + " " + counts[id], (_e,cx) => { this.filter=id; this.page=0; cx.notify(); }, t, this.filter === id))))
      .child(v_flex().id("fleet-list-" + this.page + "-" + this.filter).flex_1().min_h(0).overflow_y_scrollbar()
        .children(entries.slice(offset, offset + listSize).map(this.locations ? locationRow : line))
        .when(!entries.length, el => el.child(div().p(12).text_color(t.muted).child("No matching terminals."))))
      .child(h_flex().items_center().gap(6)
        .child(div().flex_1().text_size(11).text_color(t.muted).child(entries.length ? (offset + 1) + "–" + Math.min(offset + listSize, entries.length) + " of " + entries.length : "0 results"))
        .when(this.page > 0, el => el.child(button("fleet-prev", "Previous", (_e,cx) => { this.page--; cx.notify(); }, t)))
        .when(this.page < end, el => el.child(button("fleet-next", "Next", (_e,cx) => { this.page++; cx.notify(); }, t))))
      .when(missing.length > 0, el => el.child(div().text_size(11).text_color(t.muted)
        .child("Space data: " + missing.map(m => (m.name ?? "This computer") + " " + m.layout).join(" · "))));
  }
}
