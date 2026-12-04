import { div, image, svg } from "gpui-kit";
import { h_flex } from "gpui-base";

export const CLASH = "#ff5d6c";
const INK = "#291f29";
const colors = { blocked: "#ffc779", error: "#ff9097", working: "#78ceba", done: "#b5c9ee", idle: "#707f98", terminal: "#657080" };
const marks = { error: "×", blocked: "!", working: "▶", done: "✓", idle: "z", terminal: "$" };
const urgency = { blocked: 0, error: 0, working: 1, done: 2, idle: 3, terminal: 4 };
// Tints for one-color agent icons; others use their program tile color.
const heads = { claude: "#d97757", codex: "#7b93f0", antigravity: "#4f8cff", opencode: "#e6e6e6", copilot: "#8957e5",
  gemini: "#4796e3", cursor: "#9aa3ad", amp: "#f25c38", pi: "#e2b04a", goose: "#d8d8d8", crush: "#e05dd0" };

export const signal = state => colors[state] ?? colors.terminal;
export const mark = state => marks[state] ?? "·";
export const waiting = d => d.state === "blocked" || d.state === "error";
export const byUrgency = (a, b) => (urgency[a.state] ?? 5) - (urgency[b.state] ?? 5) || (a.since ?? Infinity) - (b.since ?? Infinity);
// Working this long without a state change is worth a look.
export const stuck = (d, now) => d.state === "working" && Number.isFinite(d.since) && now - d.since > 45 * 60e3;
export const where = d => [d.machine, d.space?.name, d.tab?.name].filter(Boolean).join(" › ");

export function elapsed(since) {
  if (!Number.isFinite(since)) return "";
  const mins = Math.max(0, Math.floor((Date.now() - since) / 60000));
  return mins < 1 ? "<1m" : mins < 60 ? mins + "m" : Math.floor(mins / 60) + "h " + mins % 60 + "m";
}

// Agents in the same folder share one checkout; two working there can overwrite each other.
export function checkout(d) {
  const cwd = d.cwd || "";
  const tree = cwd.match(/^(.*?\/\.worktrees\/[^/]+)/) ?? cwd.match(/^(.*?\/\.herdr\/worktrees\/[^/]+\/[^/]+)/);
  return cwd && d.machine + ":" + (tree ? tree[1] : cwd);
}

export function collisions(desks) {
  const working = new Map();
  for (const d of desks) if (d.state === "working" && d.cwd) {
    const key = checkout(d);
    working.set(key, [...(working.get(key) ?? []), d.id]);
  }
  return new Set([...working.values()].filter(ids => ids.length > 1).flat());
}

export function button(id, label, click, t) {
  return div().id(id).px(9).py(4).rounded(5).cursor_pointer().bg(t.raised)
    .hover(s => s.bg(t.hover)).text_size(12).accessibility_label(label)
    .on_click((e, cx) => { cx.stop_propagation(); click(e, cx); }).child(label);
}

// A badge beside a machine or space name; clicking it opens the terminal it points at.
export function badge(id, text, color, tip, click) {
  return div().id(id).px(4).rounded(3).bg(color).text_color(INK).text_size(10).font_semibold().cursor_pointer()
    .tooltip(tip).on_click((e, cx) => { cx.stop_propagation(); click(e, cx); }).child(text);
}

const pixel = (x, y, w, h, color) => div().absolute().left(x).top(y).w(w).h(h).bg(color);

// A server rack for a machine, a house for a space.
export function landmark(machine, dim) {
  const ink = dim ? "#6d7c8f" : "#b9cbd6", lamp = dim ? "#6d7c8f" : "#9ce2cc";
  const icon = div().relative().w(22).h(17).flex_none();
  if (machine) return icon.child(pixel(1, 1, 19, 15, ink))
    .children([3, 8].map(y => div().absolute().left(3).top(y).w(15).h(4).bg("#344054")
      .child(pixel(1, 1, 2, 2, lamp)).child(pixel(6, 1, 7, 1, ink))));
  return icon.child(pixel(2, 5, 18, 11, ink)).child(pixel(5, 2, 12, 3, ink))
    .children([4, 9, 14].map(x => pixel(x, 7, 3, 3, "#394758"))).child(pixel(9, 12, 3, 4, "#394758"));
}

export function title(icon, name, badges, count, t, dim) {
  return h_flex().gap(6).items_center().child(icon)
    .child(div().flex_1().min_w(0).truncate().text_size(12).font_semibold().text_color(dim ? t.muted : t.foreground).child(name))
    .children(badges).child(div().text_size(10).text_color(t.muted).child(count));
}

// The agent as a big head: its program's icon, moving with its state.
export function character(d, size, now) {
  const box = div().relative().w(size).h(size).flex_none();
  const tag = (text, bg, fg) => div().absolute().right(-3).top(-3).px(2).rounded(2).bg(bg).text_color(fg)
    .text_size(9).font_semibold().child(text);
  const p = d.program ?? {};
  if (d.state === "terminal" || !p.agent) return box.child(div().absolute().left(1).top(3).w(size - 2).h(size - 7).bg("#222b39")
    .rounded(2).border_2().border_color("#647b8b").flex().items_center().justify_center()
    .text_size(Math.max(9, Math.round(size * 0.35))).text_color("#77ccb2").child("$"));
  const color = heads[p.key] ?? p.tile ?? signal(d.state), head = size - 4;
  // svg() takes its tint from the surrounding text color.
  const face = (p.icon ? (p.tint ? svg(p.icon) : image(p.icon)) : div().rounded(4).bg(color))
    .absolute().left(2).top(3).w(head).h(head).text_color(color);
  box.child(waiting(d) ? face.loop("left", { from: 0, to: 4, period: 220 })
    : d.state === "working" ? face.loop("top", { from: 4, to: -1, period: 420 })
    : d.state === "idle" ? face.opacity(0.55).loop("top", { from: 3, to: 5, period: 2600 }) : face);
  if (waiting(d)) box.child(tag(mark(d.state), signal(d.state), INK).loop("opacity", { from: 0.35, to: 1, period: 900 }));
  else if (d.state === "done") box.child(tag("✓", signal("done"), INK));
  else if (d.state === "idle") box.child(tag("z", "#00000000", "#b9c5cb"));
  else if (stuck(d, now)) box.child(tag("⏳", "#00000000", "#eed09b"));
  return box;
}
