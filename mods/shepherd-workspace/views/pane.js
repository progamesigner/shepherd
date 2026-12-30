// Pane header view: program icon, pane name, terminal ID, session metadata, context hover card, and pane controls.

import { icon, readingTime } from "../../../core/ui.js";
import { WARN_AT, header, meter, contextCard, folder, cap, prPill } from "../../../core/card.js";
import { summarizeActivity } from "../../../core/activity.js";
import { paneHeaderName } from "../../../core/naming.js";
import { localId } from "../../../core/platform.js";
import { View, div, svg } from "gpui-kit";
import { h_flex, HoverCard } from "gpui-base";
import { panes, terminals, props, run, theme, openOverlay } from "herdr";

function programInk(baseTheme, background) {
  const rgb = [1, 3, 5].map(i => parseInt(background.slice(i, i + 2), 16));
  const linear = channel => {
    const srgb = channel / 255;
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  };
  const light = 0.2126 * linear(rgb[0]) + 0.7152 * linear(rgb[1]) + 0.0722 * linear(rgb[2]);
  const ink = (light + 0.05) / 0.05 >= 1.05 / (light + 0.05) ? 0 : 255;
  const mix = weight => "#" + rgb.map(channel =>
    Math.round(channel + (ink - channel) * weight).toString(16).padStart(2, "0")
  ).join("");
  const foreground = mix(1);
  return {
    ...baseTheme, foreground, muted: foreground, dim: mix(0.78), hover: mix(0.12),
    accent: foreground, working: foreground, blocked: foreground, done: foreground,
  };
}

export default class Pane extends View {
  init() { this.hovered = false; }

  rename(p) {
    openOverlay({
      mod: "prompt", kind: "dialog", width: 360,
      props: { title: "Rename pane", value: p.name ?? "", hint: "Empty goes back to the program's name", command: { name: "pane.rename", args: { pane: p.pane } } },
    });
  }

  me() {
    return panes().find(p => p.pane === props()?.pane);
  }

  button(t, id, iconName, command, args, action, tip) {
    return div()
      .id(id).p(3).rounded(4).text_color(t.dim)
      .hover(s => s.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => { cx.stop_propagation(); action ? action() : run(command, args); })
      .when(Boolean(tip), el => el.tooltip(tip))
      .child(svg(iconName === "pencil" ? "mods/shepherd-workspace/icons/pencil.svg" : `mods/pane/${iconName}.svg`).size(14));
  }

  render() {
    const p = this.me();
    if (!p) return div();
    const base = theme();
    const background = p.program_background;
    const t = background ? programInk(base, background) : base;
    const term = terminals().find(x => x.address === p.terminal);
    const name = paneHeaderName(p, term);
    const id = p.terminal ? localId(p.terminal) : null;
    const pic = icon(p.program, 14, p.focused ? t.foreground : t.dim);
    const st = p.status;
    const pane = p.pane;
    const { session, activity: act, acct, tight, ctx: used, pr } = header(p, term);
    const actText = act && act.phase !== "idle" ? summarizeActivity(act) : null;
    const now = Date.now();
    const facts = [
      session?.model,
      session?.effort && cap(session.effort),
      session?.fast && "⚡ Fast",
      typeof session?.cache === "number" && `cache ${session.cache}%`,
    ].filter(Boolean);
    return h_flex()
      .id(`pane-head-${pane}`).size_full().px(10).gap(8).items_center()
      .when(!background, el => el.bg(t.background)).text_size(12)
      .on_hover((hovered, cx) => { this.hovered = hovered; cx.notify(); })
      .on_click(() => run("pane.focus", { pane }))
      .when(Boolean(pic), el => el.child(pic))
      .child(div().id(`ph-name-${pane}`).flex_none().truncate().max_w(260).font_medium().text_color(t.foreground)
        .tooltip("Double-click to rename")
        .on_click((e, cx) => { if (e.click_count === 2) { cx.stop_propagation(); this.rename(p); } })
        .child(name))
      .when(Boolean(id), el => el.child(div().id(`ph-id-${pane}`).flex_none().px(5).h(17).flex().items_center().rounded(4)
        .bg(t.hover).text_size(10.5).font_family("monospace").text_color(t.dim).cursor_pointer()
        .tooltip(`Double-click to copy ${p.terminal}`)
        .on_click((e, cx) => { if (e.click_count === 2) { cx.stop_propagation(); cx.write_to_clipboard(p.terminal); } })
        .child(id)))
      .when(this.hovered, el => el.child(this.button(t, `ph-rn-${pane}`, "pencil", null, null, () => this.rename(p), "Rename")))
      .when(p.zoomed, el => el.child(h_flex().id(`ph-zoomed-${pane}`).flex_none().h(20).px(7).gap(5).items_center().rounded(6)
        .bg(t.accent + "24").text_size(11).font_medium().text_color(t.accent).cursor_pointer()
        .hover(s => s.bg(t.accent + "38")).tooltip("Show all panes")
        .on_click((_e, cx) => { cx.stop_propagation(); run("pane.zoom", { pane }); })
        .child(svg("mods/pane/unzoom.svg").size(12))
        .child(`Zoomed · ${panes().filter(o => o.tab === p.tab).length} panes`)))
      .when(facts.length > 0, el => el.child(div().flex_none().truncate().max_w(280).text_size(11.5).text_color(t.muted).child(facts.join(" · "))))
      .when(Boolean(pr), el => el.child(prPill(t, `ph-pr-${pane}`, pr)))
      .child(div().flex_1().truncate().text_color(t.dim).child(p.branch ? `${folder(p.cwd)} · ${p.branch}` : folder(p.cwd)))
      .when(used !== null || tight.length > 0, el => el.child(HoverCard.new(`ph-ctx-${pane}`).anchor("top_right").open_delay(250)
        .trigger(h_flex().id(`ph-ctx-t-${pane}`).flex_none().h(18).px(6).gap(6).items_center().rounded(5).border_1().border_color(t.border)
          .text_size(11).text_color(used >= WARN_AT ? t.ansi1 : t.muted)
          .when(used !== null, el => el.child(meter(t, used, 28)).child(`${used >= WARN_AT ? "⚠ " : ""}${used}% · ${readingTime(session?.ctx_at, now)}`))
          .children(tight.map(w => div().text_color(w.left < 20 ? t.ansi1 : t.foreground).child(`${w.label} ⚠ ${100 - w.left}% · ${readingTime(acct?.at, now)}`))))
        .content(contextCard(t, name, id ?? "", session, acct, now, act))))
      .when(Boolean(actText), el => el.child(div().flex_none().truncate().max_w(220).text_size(11.5)
        .text_color(act.phase === "blocked" ? t.blocked : act.phase === "error" ? t.ansi1 : t.muted)
        .tooltip(actText).child(actText)))
      .when(st === "working", el => el.child(svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900)))
      .when(st === "blocked", el => el.child(div().flex_none().px(6).h(18).flex().items_center().rounded(5).bg(t.blocked + "26").text_size(10.5).font_semibold().text_color(t.blocked)
        .when(Boolean(actText), s => s.tooltip(actText)).child("Needs you")))
      .when(st === "done", el => el.child(div().size(7).flex_none().rounded(4).bg(t.done)))
      .when(this.hovered, el => el
        .child(this.button(t, `ph-r-${pane}`, "split-right", "pane.split", { direction: "right", pane }))
        .child(this.button(t, `ph-d-${pane}`, "split-down", "pane.split", { direction: "down", pane }))
        .child(this.button(t, `ph-z-${pane}`, p.zoomed ? "unzoom" : "zoom", "pane.zoom", { pane }))
        .child(this.button(t, `ph-x-${pane}`, "close", "pane.close", { pane })));
  }
}
