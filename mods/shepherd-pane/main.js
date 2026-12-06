// A pane's header, cloned from the shipped `pane` mod (0.1.12):
//   { "tab": "active", "pane": { "header": { "content": { "mod": "shepherd-pane" } } } }
// Shows the program's icon, the pane's name (double-click or the pencil renames it),
// its terminal id (double-click copies it), then what `shepherd-report` put on the
// terminal's `shepherd.session` label (model, effort, prompt cache hit, pull request),
// the folder, the context used (hover for tokens and the account's quota) and the
// agent's status; buttons split, zoom and close this pane. Props from the app:
// { pane, terminal }. Click: focus the pane.

import { View, div, svg, image } from "gpui-kit";
import { h_flex, v_flex, HoverCard } from "gpui-base";
import { panes, terminals, props, run, theme, home, exec, window, shared, openOverlay } from "herdr";

function icon(p, size, color) {
  if (!p?.icon) return null;
  return p.tint ? svg(p.icon).size(size).flex_none().text_color(color) : image(p.icon).w(size).h(size).flex_none();
}

function folder(cwd) {
  if (!cwd) return "";
  const h = home();
  return cwd === h ? "~" : cwd.startsWith(h + "/") ? "~" + cwd.slice(h.length) : cwd;
}

function programInk(theme, background) {
  const rgb = [1, 3, 5].map(i => parseInt(background.slice(i, i + 2), 16));
  const linear = channel => {
    const srgb = channel / 255;
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  };
  const light = 0.2126 * linear(rgb[0]) + 0.7152 * linear(rgb[1]) + 0.0722 * linear(rgb[2]);
  const black = (light + 0.05) / 0.05;
  const white = 1.05 / (light + 0.05);
  const ink = black >= white ? 0 : 255;
  const mix = weight => "#" + rgb.map(channel =>
    Math.round(channel + (ink - channel) * weight).toString(16).padStart(2, "0")
  ).join("");
  const foreground = mix(1);
  return {
    ...theme, foreground, muted: foreground, dim: mix(0.78), hover: mix(0.12),
    accent: foreground, working: foreground, blocked: foreground, done: foreground,
  };
}

function label(terminal, key) {
  const raw = terminal?.labels?.[key];
  if (typeof raw !== "string" || !raw) return null;
  try {
    const value = JSON.parse(raw);
    return value && typeof value === "object" ? value : null;
  } catch {
    return null;
  }
}

const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);

// Opens a link on this computer, where the window is.
function openURL(url) {
  if (typeof url !== "string" || !/^https:\/\//.test(url)) return;
  const platform = window()?.platform;
  const [command, args] = platform === "macos" ? ["open", [url]] : platform === "windows" ? ["explorer.exe", [url]] : ["xdg-open", [url]];
  exec(command, args).catch(() => {});
}

// Context used, as the agent counts it: neutral, then red with a warning from WARN_AT,
// as Overview's bar turns red below a fifth left.
const WARN_AT = 80;
// A quota window shows in the header (and warns in the card) once this much of it is used.
const QUOTA_AT = 70;
const tokens = (n) => (n >= 1e6 ? `${+(n / 1e6).toFixed(n % 1e6 ? 1 : 0)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n));

function inTime(ms, now) {
  const m = Math.max(0, Math.round((ms - now) / 60000));
  return m < 60 ? `${m}m` : m < 48 * 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${Math.round(m / 1440)}d`;
}

// The account this terminal draws on, as shepherd-quota shares it.
function account(address) {
  const list = shared("shepherd.quota.accounts") ?? [];
  return list.find((a) => a.users?.includes(address)) ?? null;
}

function meter(t, used, w) {
  const color = used >= WARN_AT ? t.ansi1 : t.muted;
  return div().w(w).h(4).flex_none().rounded(2).bg(t.border)
    .child(div().h_full().w(`${Math.min(100, used)}%`).rounded(2).bg(color));
}

// The hover card: context in tokens, model, then each quota window with a tick where its time stands.
function contextCard(t, name, id, session, acct, now) {
  const used = session.ctx, size = session.size, held = session.tokens;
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
    .child(h_flex().gap(6).items_baseline()
      .child(div().text_size(17).font_semibold().child(held ? tokens(held) : `${used}%`))
      .when(Boolean(held && size), (el) => el.child(div().text_size(11.5).text_color(t.dim).child(`of ${tokens(size)}`)))
      .child(div().flex_1())
      .when(Boolean(held), (el) => el.child(div().text_size(12).text_color(used >= WARN_AT ? t.ansi1 : t.foreground).child(`${used}%`))))
    .child(meter(t, used, 276))
    .when(Boolean(compact), (el) => el.child(row("Compacts", `at about ${tokens(compact)}`, `${tokens(Math.max(0, compact - held))} to go`)))
    .when(Boolean(held && size && !compact), (el) => el.child(row("Free", tokens(Math.max(0, size - held)), `${Math.max(0, Math.round(100 - (held * 100) / size))}%`)))
    .when(Boolean(session.model), (el) => el.child(row("Model", session.model_id || session.model)))
    .when(windows.length > 0, (el) => el.child(div().h(1).bg(t.border))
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

const PR_STATE = { approved: "Approved", changes_requested: "Changes requested", pending: "Waiting for review", draft: "Draft" };

function prPill(t, id, pr) {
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

export default class Pane extends View {
  init() { this.hovered = false; }

  rename(p) {
    openOverlay({ mod: "prompt", kind: "dialog", width: 360, props: { title: "Rename pane", value: p.name ?? "",
      hint: "Empty goes back to the program's name", command: { name: "pane.rename", args: { pane: p.pane } } } });
  }

  me() {
    return panes().find((p) => p.pane === props()?.pane);
  }

  button(t, id, icon, command, args, action, tip) {
    return div()
      .id(id)
      .p(3)
      .rounded(4)
      .text_color(t.dim)
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => {
        cx.stop_propagation();
        action ? action() : run(command, args);
      })
      .when(Boolean(tip), (el) => el.tooltip(tip))
      .child(svg(icon === "pencil" ? "mods/shepherd-pane/pencil.svg" : `mods/pane/${icon}.svg`).size(14));
  }

  render(cx) {
    const p = this.me();
    if (!p) return div();
    const base = theme();
    const background = p.program_background;
    const t = background ? programInk(base, background) : base;
    const term = terminals().find((x) => x.address === p.terminal);
    const given = p.name || term?.labels?.["shepherd.pane-name"] || null;
    const name = given || ((p.program?.agent || p.program?.shell) && p.program.name) || p.title || p.program?.name || "shell";
    const id = p.terminal ? p.terminal.split("/").pop() : null;
    const pic = icon(p.program, 14, p.focused ? t.foreground : t.dim);
    const st = p.status;
    const pane = p.pane;
    // Only an agent's own report counts: a shell left behind keeps its labels.
    const session = p.program?.agent ? label(term, "shepherd.session") : null;
    const used = typeof session?.ctx === "number" ? session.ctx : null;
    const now = Date.now(), acct = session ? account(p.terminal) : null;
    const tight = (acct?.windows ?? []).slice(0, 2).filter((w) => w.left !== null && 100 - w.left >= QUOTA_AT);
    const facts = [
      session?.model,
      session?.effort && `${session.fast ? "⚡ " : ""}${cap(session.effort)}`,
      typeof session?.cache === "number" && `cache ${session.cache}%`,
    ].filter(Boolean);
    const pr = typeof session?.pr?.n === "number" ? session.pr : null;
    return h_flex()
      .id(`pane-head-${pane}`)
      .size_full()
      .px(10)
      .gap(8)
      .items_center()
      .when(!background, el => el.bg(t.background))
      .text_size(12)
      .on_hover((hovered, cx) => { this.hovered = hovered; cx.notify(); })
      .on_click(() => run("pane.focus", { pane }))
      .when(Boolean(pic), (el) => el.child(pic))
      .child(div().id(`ph-name-${pane}`).flex_none().truncate().max_w(260).font_medium().text_color(t.foreground)
        .tooltip("Double-click to rename")
        .on_click((e, cx) => { if (e.click_count === 2) { cx.stop_propagation(); this.rename(p); } })
        .child(name))
      .when(Boolean(id), (el) => el.child(div().id(`ph-id-${pane}`).flex_none().px(5).h(17).flex().items_center().rounded(4)
        .bg(t.hover).text_size(10.5).font_family("monospace").text_color(t.dim).cursor_pointer()
        .tooltip(`Double-click to copy ${p.terminal}`)
        .on_click((e, cx) => { if (e.click_count === 2) { cx.stop_propagation(); cx.write_to_clipboard(p.terminal); } })
        .child(id)))
      .when(this.hovered, (el) => el.child(this.button(t, `ph-rn-${pane}`, "pencil", null, null, () => this.rename(p), "Rename")))
      .when(p.zoomed, el => el.child(h_flex().id(`ph-zoomed-${pane}`).flex_none().h(20).px(7).gap(5).items_center().rounded(6)
        .bg(t.accent + "24").text_size(11).font_medium().text_color(t.accent).cursor_pointer()
        .hover(s => s.bg(t.accent + "38")).tooltip("Show all panes")
        .on_click((_e, cx) => { cx.stop_propagation(); run("pane.zoom", { pane }); })
        .child(svg("mods/pane/unzoom.svg").size(12))
        .child(`Zoomed · ${panes().filter(o => o.tab === p.tab).length} panes`)))
      .when(facts.length > 0, (el) => el.child(div().flex_none().truncate().max_w(280).text_size(11.5).text_color(t.muted).child(facts.join(" · "))))
      .when(Boolean(pr), (el) => el.child(prPill(t, `ph-pr-${pane}`, pr)))
      .child(div().flex_1().truncate().text_color(t.dim).child(p.branch ? `${folder(p.cwd)} · ${p.branch}` : folder(p.cwd)))
      .when(used !== null, (el) => el.child(HoverCard.new(`ph-ctx-${pane}`).anchor("top_right").open_delay(250)
        .trigger(h_flex().id(`ph-ctx-t-${pane}`).flex_none().h(18).px(6).gap(6).items_center().rounded(5).border_1().border_color(t.border)
          .text_size(11).text_color(used >= WARN_AT ? t.ansi1 : t.muted)
          .child(meter(t, used, 28))
          .child(`${used >= WARN_AT ? "⚠ " : ""}${used}%`)
          .children(tight.map((w) => div().text_color(w.left < 20 ? t.ansi1 : t.foreground).child(`${w.label} ⚠ ${w.left}% left`))))
        .content(contextCard(t, name, id ?? "", session, acct, now))))
      .when(st === "working", el => el.child(svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900)))
      .when(st === "blocked", el => el.child(div().flex_none().px(6).h(18).flex().items_center().rounded(5).bg(t.blocked + "26").text_size(10.5).font_semibold().text_color(t.blocked).child("Needs you")))
      .when(st === "done", el => el.child(div().size(7).flex_none().rounded(4).bg(t.done)))
      .when(this.hovered, el => el
        .child(this.button(t, `ph-r-${pane}`, "split-right", "pane.split", { direction: "right", pane }))
        .child(this.button(t, `ph-d-${pane}`, "split-down", "pane.split", { direction: "down", pane }))
        .child(this.button(t, `ph-z-${pane}`, p.zoomed ? "unzoom" : "zoom", "pane.zoom", { pane }))
        .child(this.button(t, `ph-x-${pane}`, "close", "pane.close", { pane })));
  }
}
