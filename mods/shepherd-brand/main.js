// The Shepherd sidebar's top bar: the command palette in the logo's place (as Herdr's
// sheet-side shows "Search or run"), then the picker, the workspace list's sort and the
// sidebar toggle. The toggle folds to the rail or hides, as the sidebar_button option says.

import { View, div, image, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { theme, run, openOverlay, window, shared, keys, layout } from "herdr";
import { SIDEBAR, DEFAULT_SIDEBAR_WIDTH, expanded, findNode, sidebarMode, rememberWidth, toggleSidebar } from "./sidebar.js";

// The same list and shared key as workspace-agents.
const SORTS = [
  { id: "priority", label: "Priority", icon: "clock" },
  { id: "grouped", label: "Grouped by space", icon: "layers" },
];
const sortOf = () => SORTS.find((s) => s.id === shared("agents.sort")) ?? SORTS[1];

// Herdr's sheet-side shortcut label, so the palette's keys read the same here.
function formatShortcut(keys, mac) {
  const labels = mac
    ? { control: "⌃", alt: "⌥", shift: "⇧", platform: "⌘", function: "Fn" }
    : { control: "Ctrl", alt: "Alt", shift: "⇧", platform: "Super", function: "Fn" };
  const modifier = new Map([
    ["ctrl", "control"], ["alt", "alt"], ["shift", "shift"], ["fn", "function"],
    ["cmd", "platform"], ["super", "platform"], ["win", "platform"],
    ["secondary", mac ? "platform" : "control"],
  ]);
  const keyLabels = new Map([...Object.entries(labels), ["escape", "Esc"], ["pageup", "Page Up"], ["pagedown", "Page Down"]]);
  const lowerAscii = text => text.replace(/[A-Z]/g, letter => letter.toLowerCase());

  return (keys ?? "").split(/\p{White_Space}+/u).filter(Boolean).map(stroke => {
    const parts = stroke.split("-");
    const held = new Set();
    let key;
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      const lower = lowerAscii(part);
      const mod = modifier.get(lower);
      if (mod) {
        held.add(mod);
      } else if (i === parts.length - 1) {
        if (/^[A-Z]$/.test(part)) held.add("shift");
        key = lower;
      } else if (parts[i + 1] === "" && stroke.endsWith("-")) {
        key = "-";
        break;
      } else if (parts[i + 1].length > 1 && parts[i + 1].startsWith(">")) {
        key = part;
        i++;
      } else {
        return stroke;
      }
    }
    // A modifier-only stroke presses the first held key in GPUI's priority order.
    if (key === undefined) {
      key = ["shift", "control", "alt", "platform", "function"].find(mod => held.has(mod));
      if (key === undefined) return stroke;
      held.delete(key);
    }
    const first = [...key][0] ?? "";
    const label = keyLabels.get(key) ?? first.toUpperCase() + key.slice(first.length);
    return [...Object.keys(labels).filter(mod => held.has(mod)).map(mod => labels[mod]), label].join(mac ? "" : " ");
  }).join(", ");
}

export default class Brand extends View {
  button(t, id, tip, icon, action) {
    return div().id(id).size(28).flex_none().flex().items_center().justify_center().rounded(6).text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click(action).tooltip(tip).child(svg(icon).size(15));
  }

  palette(t, mac, room) {
    const hint = formatShortcut(keys().find(k => k.section === "global" && k.action === "app.palette")?.keys, mac);
    return h_flex().id("palette").h(28).flex_1().min_w(0).items_center().px(8).gap(8).rounded(7)
      .bg(t.hover).text_color(t.dim).hover(s => s.bg(t.selected).text_color(t.foreground)).cursor_pointer()
      .tooltip("Search or run a command")
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click(() => run("app.palette"))
      .child(image("frame/welcome/herdr.png").size(16).rounded(4).flex_none())
      .child(div().flex_1().min_w(0).truncate().text_size(12.5).child("Herdr"))
      .when(Boolean(hint) && room >= 190, el => el.child(div().flex_none().text_size(11).child(hint)));
  }

  render() {
    const t = theme();
    const sort = sortOf();
    const win = window();
    const mac = win?.platform === "macos";
    const root = layout();
    const sidebar = findNode(root, SIDEBAR.id);
    const width = sidebar?.size?.px ?? DEFAULT_SIDEBAR_WIDTH;
    rememberWidth(root, sidebar);
    const lights = mac && !win?.fullscreen && win?.titlebar === "none";
    const toggle = this.button(t, "sidebar-toggle", !expanded(width) ? "Expand sidebar" : sidebarMode() === "hide" ? "Hide sidebar" : "Fold sidebar",
      "mods/workspace-chrome/sidebar.svg", toggleSidebar);
    // The rail: the window buttons take the row on macOS; elsewhere only the toggle fits.
    if (!expanded(width)) return h_flex().size_full().bg(t.chrome).justify_center().pt(11).items_center().when(!lights, el => el.child(toggle));
    const left = lights ? 76 : 10;
    // pt(11): the row's middle meets the tab labels' (46 - 35/2), one line across the top.
    return h_flex().size_full().bg(t.chrome).pt(11).pl(left).pr(8).gap(2).items_center()
      .child(this.palette(t, mac, width - left - 8 - 3 * 30))
      .child(this.button(t, "search", "Jump to a tab, space or agent", "mods/workspace-chrome/search.svg", () => run("mod.open", { name: "picker" })))
      .child(this.button(t, "sort", `Sort: ${sort.label}`, `mods/workspace-chrome/${sort.icon}.svg`,
        () => openOverlay({ mod: "workspace-agents", kind: "popup", width: 200, height: 140, props: { sortMenu: true } })))
      .child(toggle);
  }
}
