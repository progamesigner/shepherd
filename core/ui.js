// Shared GPUI primitives and time formatting helpers.

import { div, svg, image } from "gpui-kit";

export function findNode(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = findNode(child, id);
    if (found) return found;
  }
  return null;
}

export function icon(p, size, color) {
  if (!p?.icon) return null;
  return p.tint ? svg(p.icon).size(size).flex_none().text_color(color) : image(p.icon).w(size).h(size).flex_none();
}

export function inTime(ms, now) {
  if (!ms) return "";
  const m = Math.max(0, Math.round((ms - now) / 60000));
  return m < 60 ? `${m}m` : m < 48 * 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${Math.round(m / 1440)}d`;
}

export function ago(ms, now) {
  const m = Math.round((now - ms) / 60000);
  return m < 1 ? "just now" : m < 60 ? `${m}m ago` : m < 48 * 60 ? `${Math.round(m / 60)}h ago` : `${Math.round(m / 1440)}d ago`;
}

export function readingTime(ms, now) {
  if (!Number.isFinite(ms) || ms <= 0 || ms > now) return "–";
  const minutes = Math.floor((now - ms) / 60000);
  return minutes < 60 ? `${minutes}m` : minutes < 48 * 60 ? `${Math.floor(minutes / 60)}h` : `${Math.floor(minutes / 1440)}d`;
}

export const terminalIcon = (t, size) =>
  div().size(size).flex_none().flex().items_center().justify_center()
    .rounded(3).border(1.5).border_color(t.input ?? t.border)
    .text_size(size * 0.47).font_bold().text_color(t.dim).child(">_");
