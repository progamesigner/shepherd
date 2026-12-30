// Agent limits and context details shared by pane headers and the tab bar.

import { inTime, readingTime } from "./ui.js";
import { accounts, accountFor, session as readSession, activity as readActivity } from "./protocol.js";
import { summarizeActivity } from "./activity.js";
import { cap, modelName } from "./providers.js";
import { folder as shortenFolder } from "./platform.js";
import { div } from "gpui-kit";
import { h_flex, v_flex, HoverCard } from "gpui-base";
import { shared, home } from "herdr";

export const WARN_AT = 80;
export const STALE_MS = 30 * 60000;
export const leftColor = (t, left) => left == null ? t.dim : left < 20 ? t.ansi1 : left <= 50 ? t.ansi3 : t.foreground;
const limits = (acct, now) => (acct?.windows ?? []).filter(w => Number.isFinite(w.left) && (!w.resets || w.resets > now));
const isStale = (acct, now) => !acct?.at || acct.at > now || now - acct.at > STALE_MS;
const tokens = n => (n >= 1e6 ? `${+(n / 1e6).toFixed(n % 1e6 ? 1 : 0)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n));

export function header(pane, terminal) {
  const agent = pane.program?.agent;
  const session = agent ? readSession(terminal) : null;
  const activity = agent ? readActivity(terminal) : null;
  const acct = agent ? accountFor(accounts(shared), pane.terminal) : null;
  return { session, activity, acct };
}

function meter(t, value, width, color) {
  return div().w(width).h(4).flex_none().rounded(2).bg(t.border)
    .child(div().h_full().w(`${Math.max(0, Math.min(100, value))}%`).rounded(2).bg(color));
}

export function usageCard(t, key, { name, id, session, activity, acct }, now = Date.now()) {
  const windows = limits(acct, now).slice(0, 2);
  const warn = session?.ctx >= WARN_AT;
  const stale = isStale(acct, now);
  const trigger = h_flex().id(key + "-t").flex_none().h(20).px(5).gap(7).items_center().rounded(5)
    .hover(s => s.bg(t.hover)).text_size(11).text_color(t.muted)
    .children(windows.map(w => {
      const color = stale ? t.dim : leftColor(t, w.left);
      return h_flex().items_center().gap(4).text_color(color).child(w.label)
        .child(meter(t, w.left, 26, color)).child(`${Math.round(w.left)}%`);
    }))
    .when(windows.length > 0 && stale, el => el.child("⚠ " + readingTime(acct.at, now)))
    .when(warn, el => el.child(div().text_color(t.ansi1).child(`⚠ ctx ${session.ctx}%`)))
    .when(!windows.length && !warn, el => el.child("ⓘ"));
  return HoverCard.new(key).anchor("top_right").open_delay(250).trigger(trigger)
    .content(contextCard(t, name, id, session, acct, now, activity));
}

export function contextCard(t, name, id, session, acct, now, act = null) {
  const used = typeof session?.ctx === "number" ? session.ctx : null;
  const size = session?.size, held = session?.tokens;
  const actSummary = act && act.phase !== "idle" ? summarizeActivity(act) : null;
  const touchedCount = Array.isArray(act?.touched) ? act.touched.length : 0;
  const row = (k, v, note) => h_flex().gap(10).text_size(11.5)
    .child(div().w(64).flex_none().text_color(t.dim).child(k))
    .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(v))
    .when(Boolean(note), el => el.child(div().flex_none().text_color(t.dim).child(note)));
  const windows = limits(acct, now);
  const stale = isStale(acct, now);
  const rule = () => div().h(1).bg(t.border);
  const ctxColor = used >= WARN_AT ? t.ansi1 : t.muted;
  return v_flex().w(300).p(12).gap(8).rounded(10).bg(t.popover).shadow_md().text_color(t.foreground)
    .child(h_flex().gap(6).items_center().text_size(12).font_semibold()
      .child(div().flex_1().truncate().child(name))
      .child(div().font_family("monospace").text_size(11).text_color(t.dim).child(id)))
    .when(windows.length > 0, el => el.child(rule())
      .child(row("Limits", stale ? "Stale" : "", readingTime(acct.at, now)))
      .children(windows.map(w => {
        const color = stale ? t.dim : leftColor(t, w.left);
        return v_flex().gap(4)
          .child(h_flex().gap(8).text_size(11.5).child(w.label)
            .child(div().flex_1().text_color(t.dim).child(w.resets ? `↻ ${inTime(w.resets, now)}` : ""))
            .child(div().font_semibold().text_color(color).child(`${Math.round(w.left)}% left`)))
          .child(meter(t, w.left, 276, color));
      })))
    .when(used !== null, el => el.child(rule())
      .child(row("Context", `${used}% used`, readingTime(session?.ctx_at, now)))
      .child(meter(t, used, 276, ctxColor))
      .when(Number.isFinite(held) && size > 0, el => el.child(row("Tokens", `${tokens(held)} / ${tokens(size)}`,
        Math.abs(100 * held / size - used) > 1 ? "Raw count" : null))))
    .when(Boolean(session?.model || session?.model_id || session?.effort || session?.fast || session?.cache != null || actSummary), el => el.child(rule()))
    .when(Boolean(session?.model || session?.model_id), el => el.child(row("Model", modelName(session))))
    .when(Boolean(session?.effort), el => el.child(row("Thinking", cap(session.effort))))
    .when(session?.fast === true, el => el.child(row("Speed", "⚡ Fast")))
    .when(typeof session?.cache === "number", el => el.child(row("Cache hit", `${session.cache}%`)))
    .when(Boolean(actSummary), el => el.child(row("Activity", actSummary)))
    .when(act?.streak > 0, el => el.child(row("Failures", `${act.streak} in a row`)))
    .when(touchedCount > 0, el => el.child(row("Touched", `${touchedCount} ${touchedCount === 1 ? "file" : "files"}`)));
}

export const folder = (cwd, h = home()) => shortenFolder(cwd, h);
