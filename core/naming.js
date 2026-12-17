// Unified display naming for tabs, panes, and terminals.
// Pure ESM with no host imports.

import { LABELS, oneLine } from "./protocol.js";

// Strip leading status glyphs while preserving brackets and quotes.
export const cleanTitle = s =>
  (s ?? "").replace(/^[^\p{L}\p{N}\p{Ps}\p{Pi}]+/u, "").replace(/^\[ [!.] \] /, "").trim();

export const stripGlyph = s => (s ?? "").replace(/^[^\p{L}\p{N}]+/u, "").trim();

// A tab Herdr named itself ("tb3") falls back to its program's name.
export const tabLabel = (tab, program) =>
  (tab?.name && !/^tb\d+$/.test(tab.name) ? tab.name : program?.name || "Terminal");

// An unnamed or program-named agent tab follows its live title when informative.
export function liveTabLabel(tab, lead) {
  const prog = lead?.program?.name;
  const base = tab.named ? tab.name : prog ?? "Terminal";
  if (!lead?.program?.agent) return base;
  const live = cleanTitle(lead.title);
  const path = /^[~/]|^[A-Za-z]:\\/.test((lead.title ?? "").replace(/^[^\p{L}\p{N}~/]+/u, ""));
  const telling = live && live !== lead.terminal && live !== prog && !path && !live.includes("@") && live.toLowerCase() !== lead.program.key;
  return (tab.name === prog || !tab.named) && telling ? live : base;
}

export function terminalTitle(pane, agent) {
  return stripGlyph(pane?.title || agent?.title) || pane?.program?.name || agent?.program?.name || "Terminal";
}

export function paneLabel(pane, terminal, program) {
  return oneLine(terminal?.labels?.[LABELS.paneName]) || oneLine(pane?.name) || program?.name || stripGlyph(pane?.title) || "Terminal";
}

export function paneHeaderName(pane, terminal) {
  const given = pane?.name || terminal?.labels?.[LABELS.paneName] || null;
  return given || ((pane?.program?.agent || pane?.program?.shell) && pane.program.name) || pane?.title || pane?.program?.name || "shell";
}
