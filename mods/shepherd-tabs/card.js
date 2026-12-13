// What a pane header shows about its agent, and its hover card: shared by pane headers and the tab bar.
// Herdr keeps each mod in its folder, so shepherd-tabs/card.js is a copy: edit both.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { shared, home, exec, window } from "herdr";

// Context used, as the agent counts it: neutral, then red with a warning from WARN_AT,
// as Overview's bar turns red below a fifth left.
export const WARN_AT = 80;
// A quota window shows in the header (and warns in the card) once this much of it is used.
export const QUOTA_AT = 70;
const tokens = (n) => (n >= 1e6 ? `${+(n / 1e6).toFixed(n % 1e6 ? 1 : 0)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n));

function inTime(ms, now) {
  const m = Math.max(0, Math.round((ms - now) / 60000));
  return m < 60 ? `${m}m` : m < 48 * 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${Math.round(m / 1440)}d`;
}

// The account this terminal draws on, as shepherd-quota shares it.
export function account(address) {
  const list = shared("shepherd.quota.accounts") ?? [];
  return list.find((a) => a.users?.includes(address)) ?? null;
}

export function meter(t, used, w) {
  const color = used >= WARN_AT ? t.ansi1 : t.muted;
  return div().w(w).h(4).flex_none().rounded(2).bg(t.border)
    .child(div().h_full().w(`${Math.min(100, used)}%`).rounded(2).bg(color));
}

// The hover card: context in tokens, model, then each quota window with a tick where its time stands.
// "claude-opus-5-5[1m]" or "Opus 5.5" reads as "Claude Opus 5.5"; other makers keep their own words.
export function modelName(session) {
  const id = String(session?.model_id ?? "").replace(/\[.*\]$/, "");
  const m = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?$/.exec(id);
  if (m) return `Claude ${cap(m[1])} ${m[2]}${m[3] ? "." + m[3] : ""}`;
  const name = session?.model || id;
  return /^(opus|sonnet|haiku|fable)\b/i.test(name) ? `Claude ${name}` : name;
}

export function contextCard(t, name, id, session, acct, now) {
  const used = typeof session?.ctx === "number" ? session.ctx : null, size = session?.size, held = session?.tokens;
  // Claude Code counts its percent against the auto-compact window, smaller than the model's.
  const span = held && used > 0 ? Math.round((held * 100) / used) : null;
  const compact = span && size && span < size * 0.95 ? span : null;
  const row = (k, v, note) => h_flex().gap(10).text_size(11.5)
    .child(div().w(64).flex_none().text_color(t.dim).child(k))
    .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(v))
    .when(Boolean(note), (el) => el.child(div().flex_none().text_color(t.dim).child(note)));
  const windows = (acct?.windows ?? []).filter((w) => w.left !== null).slice(0, 2);
  return v_flex().w(300).p(12).gap(8).rounded(10).bg(t.popover).border_1().border_color(t.border).shadow_md().text_color(t.foreground)
    .child(h_flex().gap(6).items_center().text_size(12).font_semibold().child(name)
      .child(div().px(5).rounded(4).bg(t.hover).text_size(10.5).font_family("monospace").text_color(t.dim).child(id)))
    .when(used !== null, (el) => el.child(h_flex().gap(6).items_baseline()
      .child(div().text_size(17).font_semibold().child(held ? tokens(held) : `${used}%`))
      .when(Boolean(held && size), (el) => el.child(div().text_size(11.5).text_color(t.dim).child(`of ${tokens(size)}`)))
      .child(div().flex_1())
      .when(Boolean(held), (el) => el.child(div().text_size(12).text_color(used >= WARN_AT ? t.ansi1 : t.foreground).child(`${used}%`))))
      .child(meter(t, used, 276)))
    .when(Boolean(compact), (el) => el.child(row("Compacts", `at about ${tokens(compact)}`, `${tokens(Math.max(0, compact - held))} to go`)))
    .when(Boolean(held && size && !compact), (el) => el.child(row("Free", tokens(Math.max(0, size - held)), `${Math.max(0, Math.round(100 - (held * 100) / size))}%`)))
    .when(Boolean(session?.model || session?.model_id), (el) => el.child(row("Model", modelName(session), size ? `${tokens(size)} context` : null)))
    .when(Boolean(session?.effort), (el) => el.child(row("Thinking", `${cap(session.effort)}${session.fast ? " · ⚡ Fast" : ""}`)))
    .when(typeof session?.cache === "number", (el) => el.child(row("Cache hit", `${session.cache}%`)))
    .when(windows.length > 0, (el) => el.when(used !== null, (el) => el.child(div().h(1).bg(t.border)))
      .child(h_flex().text_size(11.5).font_semibold().child("Limits").child(div().flex_1())
        .child(div().font_normal().text_color(t.dim).child(acct.name ?? "")))
      .children(windows.map((w) => {
        // As Overview draws it: a bar of what is left, a tick at how much of its time is left.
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
            .when(time !== null, (el) => el.child(div().absolute().top(-2).h(8).w(2).rounded(1).bg(t.foreground).opacity(0.6).left(`${time * 100}%`))));
      })));
}

export function folder(cwd) {
  if (!cwd) return "";
  const h = home();
  return cwd === h ? "~" : cwd.startsWith(h + "/") ? "~" + cwd.slice(h.length) : cwd;
}

export function label(terminal, key) {
  const raw = terminal?.labels?.[key];
  if (typeof raw !== "string" || !raw) return null;
  try {
    const value = JSON.parse(raw);
    return value && typeof value === "object" ? value : null;
  } catch {
    return null;
  }
}

export const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);

// Opens a link on this computer, where the window is.
function openURL(url) {
  if (typeof url !== "string" || !/^https:\/\//.test(url)) return;
  const platform = window()?.platform;
  const [command, args] = platform === "macos" ? ["open", [url]] : platform === "windows" ? ["explorer.exe", [url]] : ["xdg-open", [url]];
  exec(command, args).catch(() => {});
}

const PR_STATE = { approved: "Approved", changes_requested: "Changes requested", pending: "Waiting for review", draft: "Draft" };

export function prPill(t, id, pr) {
  const color = pr.state === "approved" ? t.done : pr.state === "changes_requested" ? t.blocked : pr.state === "draft" ? t.dim : t.accent;
  return div()
    .id(id)
    .flex_none()
    .px(5)
    .h(17)
    .flex()
    .items_center()
    .rounded(5)
    .border(1)
    .border_color(color + "66")
    .text_size(10.5)
    .font_medium()
    .text_color(color)
    .cursor_pointer()
    .hover((s) => s.bg(color + "1f"))
    .tooltip(`${pr.kind === "mr" ? "Merge request" : "Pull request"} #${pr.n}${PR_STATE[pr.state] ? ` · ${PR_STATE[pr.state]}` : ""}`)
    .on_click((_e, cx) => {
      cx.stop_propagation();
      openURL(pr.url);
    })
    .child(`${pr.kind === "mr" ? "!" : "#"}${pr.n}`);
}
