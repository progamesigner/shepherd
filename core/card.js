// Agent context meter, hover card, and PR pill shared by pane headers and the tab bar.

import { inTime } from "./ui.js";
import { SHARED, reviewFor, accounts, accountFor, session as readSession, activity as readActivity, safeURL } from "./protocol.js";
import { summarizeActivity } from "./activity.js";
import { cap, modelName } from "./providers.js";
import { folder as shortenFolder, openWithHost } from "./platform.js";
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { shared, home, exec, window } from "herdr";

export const WARN_AT = 80;
export const QUOTA_AT = 70;
const tokens = n => (n >= 1e6 ? `${+(n / 1e6).toFixed(n % 1e6 ? 1 : 0)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n));

export function header(pane, terminal) {
  const agent = pane.program?.agent;
  const session = agent ? readSession(terminal) : null;
  const activity = agent ? readActivity(terminal) : null;
  const acct = agent ? accountFor(accounts(shared), pane.terminal) : null;
  const tight = (acct?.windows ?? []).slice(0, 2).filter(w => Number.isFinite(w.left) && 100 - w.left >= QUOTA_AT);
  const ctx = Number.isFinite(session?.ctx) ? session.ctx : null;
  const pr = reviewFor(shared(SHARED.reviews), pane)?.pr ?? null;
  return { session, activity, acct, tight, ctx, pr };
}

export function meter(t, used, w) {
  const color = used >= WARN_AT ? t.ansi1 : t.muted;
  return div().w(w).h(4).flex_none().rounded(2).bg(t.border)
    .child(div().h_full().w(`${Math.min(100, used)}%`).rounded(2).bg(color));
}

export function contextCard(t, name, id, session, acct, now, act = null) {
  const used = typeof session?.ctx === "number" ? session.ctx : null;
  const size = session?.size, held = session?.tokens;
  const span = held && used > 0 ? Math.round((held * 100) / used) : null;
  const compact = span && size && span < size * 0.95 ? span : null;
  const actSummary = act && act.phase !== "idle" ? summarizeActivity(act) : null;
  const touchedCount = Array.isArray(act?.touched) ? act.touched.length : 0;
  const row = (k, v, note) => h_flex().gap(10).text_size(11.5)
    .child(div().w(64).flex_none().text_color(t.dim).child(k))
    .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(v))
    .when(Boolean(note), el => el.child(div().flex_none().text_color(t.dim).child(note)));
  const windows = (acct?.windows ?? []).filter(w => w.left !== null).slice(0, 2);
  return v_flex().w(300).p(12).gap(8).rounded(10).bg(t.popover).border_1().border_color(t.border).shadow_md().text_color(t.foreground)
    .child(h_flex().gap(6).items_center().text_size(12).font_semibold().child(name)
      .child(div().px(5).rounded(4).bg(t.hover).text_size(10.5).font_family("monospace").text_color(t.dim).child(id)))
    .when(used !== null, el => el.child(h_flex().gap(6).items_baseline()
      .child(div().text_size(17).font_semibold().child(held ? tokens(held) : `${used}%`))
      .when(Boolean(held && size), el => el.child(div().text_size(11.5).text_color(t.dim).child(`of ${tokens(size)}`)))
      .child(div().flex_1())
      .when(Boolean(held), el => el.child(div().text_size(12).text_color(used >= WARN_AT ? t.ansi1 : t.foreground).child(`${used}%`))))
      .child(meter(t, used, 276)))
    .when(Boolean(compact), el => el.child(row("Compacts", `at about ${tokens(compact)}`, `${tokens(Math.max(0, compact - held))} to go`)))
    .when(Boolean(held && size && !compact), el => el.child(row("Free", tokens(Math.max(0, size - held)), `${Math.max(0, Math.round(100 - (held * 100) / size))}%`)))
    .when(Boolean(session?.model || session?.model_id), el => el.child(row("Model", modelName(session), size ? `${tokens(size)} context` : null)))
    .when(Boolean(session?.effort), el => el.child(row("Thinking", `${cap(session.effort)}${session.fast ? " · ⚡ Fast" : ""}`)))
    .when(typeof session?.cache === "number", el => el.child(row("Cache hit", `${session.cache}%`)))
    .when(Boolean(actSummary), el => el.child(row("Activity", actSummary)))
    .when(act?.streak > 0, el => el.child(row("Failures", `${act.streak} in a row`)))
    .when(touchedCount > 0, el => el.child(row("Touched", `${touchedCount} ${touchedCount === 1 ? "file" : "files"}`)))
    .when(windows.length > 0, el => el.when(used !== null, el => el.child(div().h(1).bg(t.border)))
      .child(h_flex().text_size(11.5).font_semibold().child("Limits").child(div().flex_1())
        .child(div().font_normal().text_color(t.dim).child(acct.name ?? "")))
      .children(windows.map(w => {
        const time = w.resets && w.span ? Math.max(0, Math.min(1, (w.resets - now) / w.span)) : null;
        const out = w.out && w.out > now ? w.out : null, low = w.left < 100 - QUOTA_AT;
        return v_flex().gap(4)
          .child(h_flex().gap(8).text_size(11.5)
            .child(div().w(64).flex_none().text_color(t.dim).child(w.label))
            .child(div().flex_none().font_semibold().text_color(w.left < 20 ? t.ansi1 : t.foreground).child(`${low ? "⚠ " : ""}${w.left}% left`))
            .child(div().flex_1().min_w(0).truncate().text_right().text_color(out ? t.ansi1 : t.dim)
              .child(out ? `at this pace, out in ${inTime(out, now)}` : w.resets ? `resets in ${inTime(w.resets, now)}` : "")))
          .child(div().relative().h(4).rounded(2).bg(t.border)
            .child(div().h_full().w(`${w.left}%`).rounded(2).bg(w.left < 20 ? t.ansi1 : t.muted))
            .when(time !== null, el => el.child(div().absolute().top(-2).h(8).w(2).rounded(1).bg(t.foreground).opacity(0.6).left(`${time * 100}%`))));
      })));
}

export const folder = (cwd, h = home()) => shortenFolder(cwd, h);
export { cap, modelName };

function openURL(url) {
  const safe = safeURL(url);
  if (!safe || !safe.startsWith("https://")) return;
  openWithHost(exec, window()?.platform, safe, false);
}

const PR_STATE = { approved: "Approved", changes_requested: "Changes requested", pending: "Waiting for review", draft: "Draft" };

export function prPill(t, id, pr) {
  const color = pr.state === "approved" ? t.done : pr.state === "changes_requested" ? t.blocked : pr.state === "draft" ? t.dim : t.accent;
  return div()
    .id(id).flex_none().px(5).h(17).flex().items_center().rounded(5)
    .border(1).border_color(color + "66").text_size(10.5).font_medium().text_color(color)
    .cursor_pointer().hover(s => s.bg(color + "1f"))
    .tooltip(`${pr.kind === "mr" ? "Merge request" : "Pull request"} #${pr.n}${PR_STATE[pr.state] ? ` · ${PR_STATE[pr.state]}` : ""}`)
    .on_click((_e, cx) => {
      cx.stop_propagation();
      openURL(pr.url);
    })
    .child(`${pr.kind === "mr" ? "!" : "#"}${pr.n}`);
}
