import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";

const colors = { blocked: "#ffc779", error: "#ff9097", working: "#78ceba", done: "#b5c9ee", idle: "#707f98", terminal: "#657080" };
const marks = { error: "×", blocked: "!", working: "▶", done: "✓", idle: "·", terminal: "$" };

export const signal = state => colors[state] ?? colors.terminal;
export const mark = state => marks[state] ?? "·";
export const waiting = d => d.state === "blocked" || d.state === "error";

export function elapsed(since) {
  if (!Number.isFinite(since)) return "";
  const mins = Math.max(0, Math.floor((Date.now() - since) / 60000));
  return mins < 1 ? "<1m" : mins < 60 ? mins + "m" : Math.floor(mins / 60) + "h " + mins % 60 + "m";
}

export function button(id, label, click, t) {
  return div().id(id).px(9).py(4).rounded(5).cursor_pointer().bg(t.raised)
    .hover(s => s.bg(t.hover)).text_size(12).accessibility_label(label).on_click(click).child(label);
}

function landmark(machine, lit) {
  const pixel = (x,y,w,h,color) => div().absolute().left(x).top(y).w(w).h(h).bg(color);
  const ink = lit ? "#b9cbd6" : "#8195a8", lamp = lit ? "#9ce2cc" : "#8395ac";
  const icon = div().relative().w(22).h(17).flex_none();
  if (machine) return icon.child(pixel(1,1,19,15,ink))
    .children([3,8].map(y => div().absolute().left(3).top(y).w(15).h(4).bg("#344054")
      .child(pixel(1,1,2,2,lamp)).child(pixel(6,1,7,1,ink))));
  return icon.child(pixel(2,5,18,11,ink)).child(pixel(5,2,12,3,ink))
    .children([4,9,14].map(x => pixel(x,7,3,3,"#394758"))).child(pixel(9,12,3,4,"#394758"));
}

export function buildings(id, groups, active, choose, inspect, machine) {
  return h_flex().id(id).h(machine ? 43 : 54).flex_none().px(8).gap(5).items_center().overflow_x_scroll()
    .children(groups.map(g => {
      const attention = (g.counts.error ?? 0) + (g.counts.blocked ?? 0);
      const summary = Object.entries(g.counts).map(([s,n]) => n + " " + s).join(", ");
      const lit = g.id === active;
      const stripe = h_flex().w(116).h(machine ? 4 : 8).gap(1);
      for (const state of Object.keys(colors)) {
        const n = g.counts[state];
        if (n) stripe.child(div().w(Math.max(3, Math.floor(n / g.total * 106))).h_full().bg(colors[state]));
      }
      return v_flex().id(id + "-" + g.id).w(130).flex_none().px(6).py(3).gap(3).rounded(3)
        .bg(lit ? "#404c62" : "#293244").border_1().border_color(lit ? "#9aafc8" : "#38445a")
        .accessibility_label(g.name + ", " + summary).tooltip(g.name + " · " + summary)
        .cursor_pointer().on_click((_e,cx) => choose(g,cx))
        .child(h_flex().items_center().gap(3)
          .child(landmark(machine, lit))
          .child(div().flex_1().truncate().text_size(machine ? 10 : 11).text_color("#ebeff2").child(g.name))
          .child(div().text_size(10).text_color("#b8c7d2").child(String(g.total)))
          .when(attention > 0, el => el.child(div().id(id + "-alert-" + g.id).px(3).bg("#ffce85").text_color("#332531")
            .text_size(10).tooltip("Inspect longest wait · " + elapsed(g.oldest.since))
            .on_click((_e,cx) => { cx.stop_propagation(); inspect(g.oldest,cx); }).child("!" + attention))))
        .child(stripe);
    }));
}
