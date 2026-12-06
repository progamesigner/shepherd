// The quota rail beside the overview: every account shepherd-quota knows, the one that runs out
// first on top, with what each window has left and the agents drawing on it.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { shared } from "herdr";
import { CLASH, INK, NEUTRAL, character } from "./overview.js";

const TINT = { claude: "#eed09b", codex: "#b5c9ee", copilot: "#c4a7f5", opencode: "#c9ced8", antigravity: "#9fd6f0" };
const STALE_MS = 30 * 60000;

export const accounts = () => shared("shepherd.quota.accounts") ?? [];
// The account an agent draws on, if shepherd-quota knows it.
export const accountOf = (list, id) => list.find(a => a.users?.includes(id)) ?? null;
// Its window with nothing left and when that comes back, if the account is spent.
export function spent(a, now) {
  const w = a?.windows.filter(w => w.left === 0).sort((x, y) => (y.resets ?? 0) - (x.resets ?? 0))[0];
  return w ? { label: w.label, resets: inTime(w.resets, now) } : null;
}
// Neutral while there is enough; red once under a fifth, since it is about to stop agents.
export const ink = left => left === null ? null : left < 20 ? CLASH : NEUTRAL;
// What an account has least of, in percent left; null when nothing is known.
export const least = a => a.windows.reduce((m, w) => w.left === null ? m : Math.min(m ?? 101, w.left), null);

const cap = s => s.replace(/^\w/, c => c.toUpperCase());

function inTime(ms, now) {
  if (!ms) return "";
  const m = Math.max(0, Math.round((ms - now) / 60000));
  return m < 60 ? m + "m" : m < 48 * 60 ? Math.floor(m / 60) + "h " + (m % 60) + "m" : Math.round(m / 1440) + "d";
}

export const badge = (a, size) => div().size(size).flex_none().rounded(size / 3.5).flex().items_center().justify_center()
  .bg(TINT[a.provider] ?? "#c9ced8").text_color(INK).text_size(size * 0.55).font_bold().child(a.name[0] ?? "?");

// One window: its label, a bar of what is left with a tick where its time stands, the percent and reset.
function windowRow(a, w, t, now) {
  const time = w.resets && w.span ? Math.max(0, Math.min(1, (w.resets - now) / w.span)) : null;
  // At its recent pace it runs out before it resets (from shepherd-quota); else a guess from the time left.
  const out = w.out && w.out > now ? w.out : null, early = out || (time !== null && w.left !== null && w.left < time * 100 - 10);
  return h_flex().id("q-" + a.key + "-" + w.label).gap(6).items_center().text_size(10.5)
    .tooltip(w.left === null ? w.label + ": no data" : w.label + ": " + w.left + "% left" + (w.resets ? " · resets in " + inTime(w.resets, now) : "")
      + (time !== null ? " · " + Math.round(time * 100) + "% of its time left" : "")
      + (out ? " · at this pace it runs out in " + inTime(out, now) : early ? " · runs out before it resets" : ""))
    .child(div().w(52).flex_none().truncate().text_color(t.muted).child(w.label))
    .child(div().relative().flex_1().min_w(0).h(6).rounded(3).bg(t.border)
      .child(div().h_full().w((w.left ?? 0) + "%").rounded(3).bg(ink(w.left) ?? t.border))
      .when(time !== null, el => el.child(div().absolute().top(-3).h(12).w(2).rounded(1).bg(t.foreground).opacity(0.6)
        .left(time * 100 + "%"))))
    .child(div().w(32).flex_none().text_right().font_semibold().text_color(ink(w.left) ?? t.muted)
      .child(w.left === null ? "–" : w.left + "%"))
    .child(div().w(58).flex_none().whitespace_nowrap().text_right().text_color(early ? CLASH : t.muted)
      .child(out ? "⌛ " + inTime(out, now) : w.resets ? "↻ " + inTime(w.resets, now) : ""));
}

// One account on one line: its badge and name, then each window's percent and reset.
export function accountLine(a, t, now) {
  return h_flex().gap(8).items_center().text_size(11.5).flex_wrap()
    .child(badge(a, 16)).child(div().font_semibold().child(a.name))
    .children(a.windows.map(w => h_flex().gap(4).items_center()
      .child(div().text_color(t.muted).child(w.label))
      .child(div().font_semibold().text_color(ink(w.left) ?? t.muted).child(w.left === null ? "–" : w.left + "%"))
      .when(Boolean(w.resets), el => el.child(div().text_color(t.muted).child("↻ " + inTime(w.resets, now))))));
}

// The rail. Clicking an account lights up only its agents on the left; again lets go.
export function quotaRail(o, list, desks, top = null) {
  const { t, now } = o;
  const card = a => {
    const on = o.account === a.key, users = (a.users ?? []).map(id => desks.get(id)).filter(Boolean);
    const stale = now - a.at > STALE_MS;
    return v_flex().id("acct-" + a.key).p(10).gap(7).rounded(10).cursor_pointer()
      .bg(on ? t.foreground + "12" : t.surface).border_1().border_color(on ? t.foreground + "88" : "#00000000")
      .hover(s => s.border_color(t.foreground + "40"))
      .tooltip((on ? "Click to show every agent" : "Click to show only its agents") + (stale ? "\nNumbers from " + inTime(2 * now - a.at, now) + " ago" : ""))
      .on_click((_e, cx) => { cx.stop_propagation(); o.pickAccount(on ? null : a.key, cx); })
      .child(h_flex().gap(7).items_center()
        .child(badge(a, 18))
        .child(v_flex().min_w(0)
          .child(div().truncate().text_size(12).font_semibold().child(a.name + (a.plan && !a.plan.startsWith(a.name) ? " · " + cap(a.plan) : "")))
          .child(div().truncate().text_size(10.5).text_color(t.muted).child(a.who)))
        .child(div().flex_1())
        .child(h_flex().flex_none().items_center().children(users.slice(0, 4).map((d, i) =>
          div().ml(i ? -5 : 0).size(18).rounded_full().bg(t.raised).border_1().border_color(t.surface).flex().items_center().justify_center()
            .child(character(d, 12, now, false)))))
        .child(div().flex_none().text_size(10.5).text_color(t.muted).child(users.length ? String(users.length) : "idle")))
      .children(a.windows.map(w => windowRow(a, w, t, now)))
      .when(stale, el => el.opacity(0.6));
  };
  return v_flex().id("ov-quota").w(300).flex_none().h_full().min_h(0).overflow_y_scroll().p(14).gap(10)
    .bg(t.background).border_l_1().border_color(t.border)
    .when(Boolean(top), el => el.child(top))
    .child(h_flex().items_center().child(div().text_size(12.5).font_semibold().child("Quota"))
      .child(div().flex_1()).child(div().text_size(10.5).text_color(t.muted).child("runs out first on top")))
    .children(list.length ? list.map(card)
      : [div().text_size(11.5).line_height(1.5).text_color(t.muted).child("No quota yet. It comes from the Shepherd Quota mod's sidebar foot.")]);
}

// Always in the header: one pill for the account lowest on quota, if under a fifth.
export function quotaPill(o, list, open) {
  const low = list.filter(a => (least(a) ?? 101) < 20).sort((a, b) => least(a) - least(b))[0];
  if (!low) return null;
  const out = spent(low, o.now ?? Date.now());
  return h_flex().id("ov-quota-pill").h(28).px(9).gap(6).items_center().rounded(8).cursor_pointer()
    .bg(CLASH + "1a").border_1().border_color(CLASH + "55").text_size(11.5)
    .tooltip("The account lowest on quota, of all agents'\nClick to light up the agents that use it")
    .on_click((_e, cx) => { cx.stop_propagation(); open?.(low.key, cx); })
    .child(div().text_color(o.t.muted).child("Quota"))
    .child(badge(low, 16)).child(div().text_color(o.t.foreground).child(low.name))
    .child(div().font_semibold().text_color(CLASH).child(least(low) + "%"))
    .when(Boolean(out?.resets), el => el.child(div().text_color(o.t.muted).child("↻ " + out.resets)));
}

// The open agent's own account, small, under its context bar: its name and first two windows.
export function ownQuota(a, t, now) {
  return h_flex().id("ov-own-quota").gap(5).items_center().text_size(10.5)
    .tooltip((a.plan ? a.plan + "\n" : "") + a.windows.map(w => w.label + " " + (w.left ?? "–") + "% left"
      + (w.resets ? " · resets in " + inTime(w.resets, now) : "") + (w.out > now ? " · at this pace runs out in " + inTime(w.out, now) : "")).join("\n"))
    .child(div().text_color(t.muted).child(a.name))
    .children(a.windows.slice(0, 2).map(w => h_flex().gap(3).items_center()
      .child(div().text_color(t.muted).child(w.label))
      .child(div().font_semibold().text_color(ink(w.left) ?? t.muted).child(w.left === null ? "–" : w.left + "%"))));
}
