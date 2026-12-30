// Workspace sidebar list: spaces, agents, plain terminals, sub-agent trees, snooze, and drag reordering.

import { findNode, icon } from "../../../core/ui.js";
import { checkoutKey, LABELS, SHARED, oneLine, snooze as snoozeOf, activity as readActivity } from "../../../core/protocol.js";
import { summarizeActivity } from "../../../core/activity.js";
import { folder, openWithHost } from "../../../core/platform.js";
import { stripGlyph, tabLabel, terminalTitle, paneLabel } from "../../../core/naming.js";
import { journal } from "../../../core/journal.js";
import { LabelReconciler } from "../state/labels.js";
import { SpaceState, assignColors, gitTail, chevron } from "../state/spaces.js";
import { SORTS, sortOf, toggleSidebar } from "../state/sidebar.js";
import { badgeFor, safeURL } from "../state/badges.js";
import { descendants } from "../state/tree.js";
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, HoverCard } from "gpui-base";
import { agents, terminals, panes, focused, spaces, run, hc, exec, notify, theme, setShared, setAgentOrder, openOverlay, closeOverlay, props, window, layout, layoutOptions, home } from "herdr";

const WIDE = 160;
const narrow = () => (findNode(layout(), "sidebar")?.size?.px ?? Infinity) < WIDE;

function helperChoices() {
  try {
    const value = JSON.parse(localStorage.getItem("helpers.folded") ?? "{}");
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}

const helpersFolded = address => helperChoices()[address] ?? layoutOptions().helpers === "folded";
const setHelpersFolded = (address, folded) =>
  localStorage.setItem("helpers.folded", JSON.stringify({ ...helperChoices(), [address]: folded }));

function openMenu(kind, target, height) {
  openOverlay({ mod: "shepherd-workspace", kind: "popup", width: 220, height, props: { view: "menu", tab: kind, target } });
}

function clock(ms) {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function until(ms, now) {
  const d = new Date(ms), today = new Date(now);
  const sameDay = d.toDateString() === today.toDateString();
  return sameDay ? `until ${clock(ms)}` : `until ${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d.getDay()]} ${clock(ms)}`;
}

function snoozeChoices(now) {
  const at = (days, hour) => { const d = new Date(now); d.setDate(d.getDate() + days); d.setHours(hour, 0, 0, 0); return d.getTime(); };
  const tonight = at(0, 19);
  return [
    { id: "hour", label: "1 hour", until: now + 3600000 },
    ...(tonight - now > 3600000 ? [{ id: "tonight", label: "Tonight", until: tonight }] : []),
    { id: "tomorrow", label: "Tomorrow morning", until: at(1, 9) },
  ];
}

function openURL(url) {
  const safe = safeURL(url);
  if (safe) openWithHost(exec, window()?.platform, safe, false);
}

const RANK = { blocked: 4, done: 3, working: 2, idle: 1 };
const kidStatus = (k, listed) => {
  const s = listed.get(k.address) ?? k.status;
  return s === "error" ? "blocked" : s === "done" ? "idle" : s;
};
const SECTION = { 4: "Needs you", 3: "Done", 2: "Working", 1: "Idle" };
const SECTION_STATUS = { 4: "blocked", 3: "done", 2: "working" };

export default class Agents extends View {
  init(_props, cx) {
    if (props()?.sortMenu || props()?.snoozeMenu) return;
    this.folded = new Set(["snoozed"]);
    this.sp = new SpaceState(cx);
    this.labels = new LabelReconciler();
    this.pressed = null;
    this.over = null;
    this.rowPressed = null;
    this.rowOver = null;
    this.changed = JSON.parse(localStorage.getItem("changed") ?? "{}");
    this.journal = journal(localStorage, setShared);
    this.pendingPins = JSON.parse(localStorage.getItem("pins") ?? "[]");
    if (!this.pendingPins.length) localStorage.removeItem("pins");
    this.migratingPins = new Set();
    this.snoozeMoved = new Set();
    this.waking = new Set();
    cx.timer.every(30000, cx => {
      this.labels.reconcile(cx, terminals(), panes(), spaces());
      cx.notify();
    });
  }

  track(list, now) {
    let dirty = false;
    for (const a of list) {
      const s = a.status === "done" ? "idle" : a.status;
      if (this.changed[a.address]?.s === s) continue;
      this.changed[a.address] = { s, at: now };
      dirty = true;
    }
    if (!dirty) return;
    const listed = new Set(list.map(a => a.address));
    for (const [k, c] of Object.entries(this.changed)) if (!listed.has(k) && now - c.at > 30 * 86400000) delete this.changed[k];
    localStorage.setItem("changed", JSON.stringify(this.changed));
  }

  migratePins(all) {
    const listed = new Map(all.filter(t => t.state === "live").map(t => [t.address, t]));
    const pending = this.pendingPins.filter(address => {
      const terminal = listed.get(address);
      if (!terminal) return true;
      if (terminal.labels?.[LABELS.herdrPinned]) return false;
      if (!this.migratingPins.has(address)) {
        this.migratingPins.add(address);
        run("terminal.pin", { terminal: address, pinned: true });
      }
      return true;
    });
    if (pending.length === this.pendingPins.length) return;
    this.pendingPins = pending;
    if (pending.length) localStorage.setItem("pins", JSON.stringify(pending));
    else localStorage.removeItem("pins");
  }

  since(a) { return this.changed[a.address]?.at ?? 0; }

  hold(list) {
    const cur = list.find(a => a.focused);
    const same = cur && cur.address === this.held?.address;
    if (!same || cur.status !== "idle") this.held = cur ? { address: cur.address, rank: RANK[cur.status] ?? 0 } : null;
  }

  rank(a) {
    const sawDone = a.address === this.held?.address && this.held.rank === RANK.done && a.status === "idle";
    return sawDone ? RANK.done : RANK[a.status] ?? 0;
  }

  setSnooze(address, value) {
    const text = value ? `${LABELS.snooze}=${JSON.stringify(value)}` : `${LABELS.snooze}=`;
    hc(["label", address, text])
      .then(r => { if (r.code !== 0) throw Error(r.stderr || `Could not ${value ? "snooze" : "wake"} ${address}`); })
      .catch(error => {
        this.waking?.delete(address);
        notify({ title: "Shepherd", body: String(error.message ?? error), level: "error" });
      });
  }

  wake(address) {
    this.waking.add(address);
    this.setSnooze(address, null);
  }

  wakeDue(snoozed, now) {
    for (const [a, s] of snoozed) {
      if (a.status !== s.from) this.snoozeMoved.add(a.address);
      const news = (a.status === "blocked" || a.status === "done") && this.snoozeMoved.has(a.address);
      if ((now < s.until && !news) || this.waking.has(a.address)) continue;
      this.snoozeMoved.delete(a.address);
      this.wake(a.address);
    }
  }

  choiceMenu(t, snooze) {
    const now = Date.now();
    const choices = snooze ? snoozeChoices(now) : SORTS;
    const selected = snooze ? null : sortOf().id;
    const menuIcon = (name, color) => svg(`mods/workspace-chrome/${name}.svg`).size(14).flex_none().text_color(color);
    return v_flex().w_full().p(5).bg(t.popover).text_size(12.8)
      .child(div().px(8).pt(4).pb(6).text_size(11).text_color(t.dim).child(snooze ? "Snooze until" : "Sort agents"))
      .children(choices.map(c => h_flex().id(`${snooze ? "snooze" : "sort"}-${c.id}`)
        .h(31).px(8).gap(9).rounded(7).items_center().text_color(t.foreground).hover(el => el.bg(t.hover))
        .on_click(() => {
          if (snooze) this.setSnooze(snooze.address, { until: c.until, from: snooze.status, at: now });
          else setShared(SHARED.agentsSort, c.id);
          closeOverlay(props().overlay);
        })
        .when(!snooze, el => el.child(menuIcon(c.icon, t.muted)))
        .child(div().flex_1().child(c.label))
        .when(Boolean(snooze), el => el.child(div().text_size(11).text_color(t.dim).child(until(c.until, now).replace("until ", ""))))
        .when(c.id === selected, el => el.child(menuIcon("check", t.foreground)))));
  }

  peek(addr) { run("terminal.peek", { terminal: addr }); }

  subRow(t, s, shown) {
    const k = s.t;
    const st = kidStatus(k, this.listed);
    const pic = icon(k.program, 14, t.foreground);
    const on = k.address === shown;
    return h_flex()
      .id(`sub-${k.address}`).relative().mt(2).pl(39 + s.lines.length * 13).pr(8).rounded(8).h(26).flex_none()
      .gap(0).items_center().text_size(12.5).when(on, el => el.bg(t.raised)).hover(el => el.bg(t.hover))
      .on_click(() => this.peek(k.address))
      .children(s.lines.flatMap((l, j) => {
        const x = 39 + j * 13, rail = () => div().absolute().left(x).top(-2).w(1.5).h(28).bg(t.input);
        if (l === "│") return [rail()];
        if (l === "├") return [rail(), div().absolute().left(x).top(12).w(9).h(1.5).bg(t.input)];
        if (l === "└") return [div().absolute().left(x).top(-2).w(9).h(15.5).border_l(1.5).border_b(1.5).rounded_bl(6).border_color(t.input)];
        return [];
      }))
      .when(Boolean(pic), el => el.child(div().mr(8).child(pic)))
      .child(div().flex_1().truncate().text_color(on ? t.foreground : t.muted).child(k.name || k.template || k.program?.name || k.address))
      .child(this.status(t, { status: st }));
  }

  status(t, a) {
    const color = t[a.status] ?? t.dim;
    if (a.status === "working") return svg("mods/workspace-chrome/spinner.svg").size(12).mx(1).flex_none().text_color(t.working).spin(900);
    if (a.status === "blocked") return div().size(14).flex_none().flex().items_center().justify_center()
      .text_size(13).text_color(t.blocked).tooltip("Needs you").child("⚠");
    if (a.status === "idle") return div().size(7).mx(3).flex_none().rounded(4).border(1.5).border_color(t.idle ?? t.dim);
    return div().size(7).mx(3).flex_none().rounded(4).bg(a.status === "done" ? color : t.dim + "00");
  }

  badgePill(t, id, badge) {
    const named = t[badge.color];
    const color = badge.color?.startsWith("#") ? badge.color : typeof named === "string" ? named : t.accent;
    return div()
      .id(id).flex_none().px(4).h(15).flex().items_center().rounded(4).border(1).border_color(color + "66")
      .text_size(10).font_medium().text_color(color)
      .when(Boolean(badge.url), el => el.cursor_pointer().hover(s => s.bg(color + "1f"))
        .on_click((_e, cx) => { cx.stop_propagation(); openURL(badge.url); }))
      .tooltip(badge.title).child(div().max_w(99).truncate().child(badge.text));
  }

  hoverButton(t, id, iconName, tip, action, pin = null) {
    const button = pin === null ? div().p(2).rounded(4) : div().size(20).flex().items_center().justify_center().rounded(5)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation());
    return button.id(id).flex_none().text_color(pin ? t.foreground : t.dim).cursor_pointer()
      .hover(s => s.bg(pin === null ? t.hover : t.input ?? t.border).text_color(t.foreground)).tooltip(tip)
      .on_click((_e, cx) => { cx.stop_propagation(); action(); this.hovered = null; cx.notify(); })
      .child(svg(`mods/workspace-chrome/${iconName}.svg`).size(13));
  }

  pinOverlay(t, key, terminal, pinned) {
    return div().absolute().left(6).top(0).bottom(0).w(20).flex().items_center()
      .child(this.hoverButton(t, `pin-${key}`, pinned ? "pin-off" : "pin", pinned ? "Unpin" : "Pin to the top",
        () => run("terminal.pin", { terminal, pinned: !pinned }), Boolean(pinned)));
  }

  tabMenu(ctx, tab) {
    return (_e, cx) => { cx.stop_propagation(); if (tab) openMenu("tab", { id: tab, space: ctx.spaceOfTab.get(tab) }, 290); };
  }

  rowMenu(ctx, tab, pane, terminal) {
    if (!pane || !ctx.multi.has(tab)) return this.tabMenu(ctx, tab);
    return (_e, cx) => { cx.stop_propagation(); openMenu("pane", { pane, terminal, tab, space: ctx.spaceOfTab.get(tab), withTab: true }, 460); };
  }

  tabHead(t, tab, ctx, count) {
    const st = tab.status;
    return h_flex()
      .id(`th-${tab.id}`).mt(4).px(8).h(24).flex_none().rounded(6).items_center().gap(7)
      .text_size(11.5).text_color(tab.active ? t.foreground : t.muted).cursor_pointer().hover(s => s.bg(t.hover))
      .on_click(() => run("tab.select", { id: tab.id }))
      .on_mouse_down("right", this.tabMenu(ctx, tab.id))
      .child(svg("mods/workspace-chrome/layers.svg").size(12).flex_none().text_color(t.dim))
      .child(div().flex_1().min_w(0).truncate().font_medium().child(/^\d+$/.test(tab.name ?? "") ? `Tab ${tab.name}` : tabLabel(tab, null)))
      .child(div().flex_none().text_size(10.5).text_color(t.dim).child(`${count} panes`))
      .when(st && st !== "idle", el => el.child(this.status(t, { status: st })));
  }

  paneRow(t, ctx, { id, key, pane, tab, terminal, grouped, tooltip, focused: isFocused }) {
    return h_flex().id(id).relative().mt(2).px(8).when(grouped, el => el.ml(12))
      .h(28).flex_none().rounded(7).items_center().gap(8)
      .when(Boolean(tooltip), el => el.tooltip(tooltip))
      .when(isFocused, el => el.bg(t.selected))
      .cursor_pointer().hover(s => s.bg(t.hover))
      .on_hover((on, cx) => {
        if (on) this.hovered = key;
        else if (this.hovered === key) this.hovered = null;
        cx.notify();
      })
      .on_click(() => run("pane.focus", { pane }))
      .on_mouse_down("right", this.rowMenu(ctx, tab, pane, terminal));
  }

  terminalRow(t, p, ctx, at = "", grouped = false, spaceGit) {
    const key = `${at}pane-${p.pane}`;
    const terminal = ctx.terminalByAddress.get(p.terminal);
    const tabName = tabLabel(ctx.tabByID.get(p.tab), p.program);
    const paneName = ctx.multi.has(p.tab) ? paneLabel(p, terminal, p.program?.shell ? null : p.program) : oneLine(terminal?.labels?.[LABELS.paneName]);
    const firstLine = grouped ? paneName : paneName && paneName !== tabName ? `${tabName} · ${paneName}` : tabName;
    const running = p.program && !p.program.shell && p.program.name ? p.program.name : "";
    const second = [running !== paneName && running, folder(p.cwd, home())].filter(Boolean).join(" · ") || stripGlyph(p.title);
    const isPinned = Boolean(terminal?.labels?.[LABELS.herdrPinned]);
    const badge = badgeFor(terminal, ctx.gitFor(p), spaceGit);
    const hovered = this.hovered === key;
    const pic = icon(p.program, 16, t.dim) ?? div().size(16).flex_none().flex().items_center().justify_center()
      .rounded(4).border(1.5).border_color(t.input).text_size(7.5).font_bold().text_color(t.dim).child(">_");
    return this.paneRow(t, ctx, {
      id: `tm-${at}${p.pane}`, key, pane: p.pane, tab: p.tab, terminal: p.terminal,
      grouped, tooltip: second, focused: ctx.focusedPane === p.pane,
    })
      .child(hovered && p.terminal ? div().size(16).flex_none() : pic)
      .child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(firstLine))
      .when(Boolean(badge), el => el.child(this.badgePill(t, `badge-${key}`, badge)))
      .child(div().w(14).flex_none())
      .when(hovered && Boolean(p.terminal), el => el.child(this.pinOverlay(t, key, p.terminal, isPinned)));
  }

  headerButton(t, id, tip, child, action) {
    return div().id(id).size(20).flex_none().flex().items_center().justify_center().rounded(5)
      .text_color(t.dim).cursor_pointer().hover(s => s.bg(t.hover).text_color(t.foreground)).tooltip(tip)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => { cx.stop_propagation(); action(cx); })
      .child(child);
  }

  dragRow(t, key, scope, ids, id, children, move) {
    const from = this.rowPressed?.scope === scope ? ids.indexOf(this.rowPressed.id) : -1;
    const here = ids.indexOf(id);
    return v_flex().relative().id(key).flex_none()
      .when(from >= 0 && from === here && this.rowOver !== null && this.rowOver !== id, el => el.opacity(0.5))
      .when(from >= 0 && this.rowOver === id && from !== here, el => el.child(
        div().absolute().left(0).right(0).h(2).bg(t.accent).when(from < here, line => line.bottom(0)).when(from > here, line => line.top(0)),
      ))
      .on_mouse_down("left", () => { this.rowPressed = { scope, id }; this.rowOver = id; })
      .on_mouse_move((_e, cx) => {
        if (!this.rowPressed) return;
        const over = this.rowPressed.scope === scope ? id : null;
        if (this.rowOver !== over) { this.rowOver = over; cx.notify(); }
      })
      .on_mouse_up("left", (_e, cx) => {
        const source = this.rowPressed;
        this.rowPressed = null; this.rowOver = null;
        if (source?.scope === scope && source.id !== id && here >= 0 && ids.includes(source.id)) move(source.id, here);
        cx.notify();
      })
      .children(children);
  }

  spaceHeader(t, { w, i, g, tree, cwd }, members) {
    const id = `sp-${w.id}`;
    const open = !this.folded.has(id);
    const top = members.reduce((m, it) => ((RANK[it.status] ?? 0) > (RANK[m] ?? 0) ? it.status : m), null);
    const button = (bid, tip, child, action) => this.headerButton(t, bid, tip, child, action);
    const row = (label, value) => h_flex().gap(10).text_size(12)
      .child(div().w(92).flex_none().text_color(t.muted).child(label))
      .child(div().flex_1().min_w(0).child(String(value)));
    const details = v_flex().w(340).p(12).gap(7).rounded(10).bg(t.popover)
      .border_1().border_color(t.border).shadow_md().text_color(t.foreground)
      .child(div().text_size(13).font_semibold().child(w.name))
      .when(Boolean(w.machine), el => el.child(row("Machine", w.machine)))
      .when(Boolean(cwd), el => el.child(row("Folder", cwd)))
      .when(Boolean(g), el => el
        .child(div().h(1).bg(t.border))
        .child(row("Repository", g.name))
        .child(row("Branch", g.branch ?? "Detached HEAD"))
        .when(Boolean(g.linked), el => el.child(row("Checkout", "Linked worktree")))
        .when(g.ahead > 0, el => el.child(row("Ahead", g.ahead)))
        .when(g.behind > 0, el => el.child(row("Behind", g.behind)))
        .child(row("Changed files", g.dirty)));
    return h_flex().relative().w_full().id(id).mt(4).h(28).px(8).flex_none().gap(8).items_center().rounded(8)
      .cursor_pointer().hover(s => s.bg(t.hover))
      .when(this.pressed === i && this.over !== i, el => el.opacity(0.5))
      .when(this.pressed !== null && this.over === i && this.pressed !== i, el => el.child(
        div().absolute().left(0).right(0).h(2).bg(t.accent).when(this.pressed < i, line => line.bottom(0)).when(this.pressed > i, line => line.top(0)),
      ))
      .on_mouse_down("left", () => { this.pressed = i; this.over = i; })
      .on_mouse_move((_e, cx) => {
        const source = spaces()[this.pressed];
        const over = source && (source.machine ?? null) === (w.machine ?? null) ? i : null;
        if (this.pressed !== null && this.over !== over) { this.over = over; cx.notify(); }
      })
      .on_mouse_up("left", (_e, cx) => {
        const from = this.pressed, over = this.over;
        this.pressed = null; this.over = null;
        if (from !== null && over === i && from !== i) run("space.move", { id: spaces()[from].id, index: i + 1 });
        else if (from === i) run("space.select", { id: w.id });
        cx.notify();
      })
      .on_mouse_down("right", () => openMenu("space", { id: w.id }, 260))
      .child(HoverCard.new(`details-${id}`).anchor("top_left").open_delay(350).trigger(tree
        ? h_flex().w(18).flex_none().justify_center().child(svg("mods/workspace-chrome/branch.svg").size(13).text_color(t.dim))
        : layoutOptions().space_marks === "letter"
          ? h_flex().size(18).flex_none().rounded(5).bg(this.avatarFill(t, w.id)).items_center().justify_center()
            .text_size(10.5).font_bold().text_color("#ffffff").child([...w.name][0]?.toUpperCase() ?? "?")
          : h_flex().w(18).flex_none().items_center().justify_center()
            .child(div().size(8).rounded_full().bg(this.avatarFill(t, w.id)))).content(details))
      .child(div().flex_none().max_w(120).truncate().font_medium().text_color(w.active ? t.foreground : t.muted).child(w.name))
      .child(div().flex_1())
      .when(Boolean(g?.ahead || g?.behind || g?.dirty), el => el.child(gitTail(t, g)))
      .when(!open && members.length > 0, el => el.child(div().flex_none().text_size(11).text_color(t[top] ?? t.dim).child(String(members.length))))
      .child(button(`sp-new-${w.id}`, "New terminal or agent here", svg("mods/workspace-chrome/plus.svg").size(13), () => {
        run("space.select", { id: w.id });
        openOverlay({ mod: "new-menu", kind: "popup", width: 250, height: 512 });
      }))
      .child(button(`sp-fold-${w.id}`, open ? "Fold" : "Unfold", chevron(open), cx => {
        open ? this.folded.add(id) : this.folded.delete(id);
        cx.notify();
      }));
  }

  machineHeader(t, m, shown) {
    const sp = this.sp;
    const repair = sp.reconnecting[m];
    const machine = sp.machines.find(k => k.name === m) ?? repair?.machine;
    const connected = !m || machine?.state === "connected";
    const rebuilt = sp.rebuilt(machine) || !!repair;
    const folded = sp.foldedMachines.has(m);
    const dragging = this.machinePressed !== undefined;
    const from = shown.indexOf(this.machinePressed), here = shown.indexOf(m);
    return h_flex().relative().id(`machine-${m ?? "local"}`).mt(4).h(26).flex_none().px(8).gap(7).items_center().text_size(11).text_color(t.dim).rounded(6)
      .when(dragging && this.machinePressed === m && this.machineOver !== m, el => el.opacity(0.5))
      .when(dragging && this.machineOver === m && this.machinePressed !== m, el => el.child(
        div().absolute().left(0).right(0).h(2).bg(t.accent).when(from < here, line => line.bottom(0)).when(from > here, line => line.top(0)),
      ))
      .on_mouse_down("left", () => { this.machinePressed = m; this.machineOver = m; })
      .on_mouse_move((_e, cx) => { if (this.machinePressed !== undefined && this.machineOver !== m) { this.machineOver = m; cx.notify(); } })
      .on_mouse_up("left", (_e, cx) => {
        const source = this.machinePressed;
        this.machinePressed = undefined; this.machineOver = undefined;
        if (source !== undefined && source !== m) sp.moveMachine(source, m, shown);
        cx.notify();
      })
      .child(svg(`mods/workspace-chrome/${m ? "server" : "monitor"}.svg`).size(13).flex_none())
      .child(div().flex_1().truncate().child(m ?? "This computer"))
      .when(!connected && !rebuilt, el => el.child(div().flex_none().child((machine?.state ?? "asleep").replace(/_/g, " "))))
      .when(rebuilt, el => el.child(h_flex().flex_none().gap(3).items_center()
        .child(div().max_w(140).truncate().child(repair?.error || "rebuilt ·"))
        .child(div().id(`machine-connect-${m}`).text_color(repair?.error ? t.blocked : t.muted)
          .hover(s => s.text_color(t.foreground))
          .tooltip(repair?.error || "This machine was rebuilt or replaced. Click to connect to the new one.")
          .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
          .on_click((_e, cx) => { cx.stop_propagation(); sp.reconnect(machine, cx); })
          .child(repair?.busy ? "Connecting…" : "Connect"))))
      .child(div().size(6).rounded(3).flex_none().bg(connected ? t.ansi2 : t.dim))
      .when(connected, el => el.child(this.headerButton(t, `machine-add-${m ?? "local"}`, "New space there",
        svg("mods/workspace-chrome/plus.svg").size(13), () => run("space.new", { machine: m ?? "" }))))
      .child(this.headerButton(t, `machine-fold-${m ?? "local"}`, folded ? "Unfold" : "Fold", chevron(!folded), cx => {
        sp.toggleMachine(m); cx.notify();
      }));
  }

  render(cx) {
    const t = theme();
    const popup = props();
    if (popup?.sortMenu || popup?.snoozeMenu) return this.choiceMenu(t, popup.snoozeMenu);
    const collapsed = narrow();
    const sort = sortOf();
    let list = agents();
    this.listed = new Map(list.map(a => [a.address, a.status]));
    const all = terminals(), allPanes = panes(), allSpaces = spaces();
    this.labels.observe(cx, all, allPanes, allSpaces);
    const terminalByAddress = new Map(all.map(terminal => [terminal.address, terminal]));
    const paneByID = new Map(allPanes.map(pane => [pane.pane, pane]));
    const tabByID = new Map(allSpaces.flatMap(space => space.tabs ?? []).map(tab => [tab.id, tab]));
    const spaceOfTab = new Map(allSpaces.flatMap(space => (space.tabs ?? []).map(tab => [tab.id, space.id])));
    const paneCount = new Map(), byTab = new Map();
    for (const pane of allPanes) {
      if (!byTab.has(pane.tab)) byTab.set(pane.tab, []);
      byTab.get(pane.tab).push(pane);
      if (pane.terminal) paneCount.set(pane.tab, (paneCount.get(pane.tab) ?? 0) + 1);
    }
    const multi = new Set([...paneCount].filter(([, n]) => n > 1).map(([tab]) => tab));
    const gitFor = p => {
      const git = this.sp.git[checkoutKey(p)];
      return p?.branch && p.branch !== git?.branch ? null : git;
    };
    const focus = focused();
    const ctx = { terminalByAddress, tabByID, spaceOfTab, gitFor, multi, focusedPane: focus?.pane ?? null };
    this.avatarFill = assignColors(allSpaces);
    this.migratePins(all);
    const shown = focus?.agent;
    const now = Date.now();
    this.track(list, now);
    this.journal(list, now);
    this.hold(list);

    const snoozes = new Map();
    for (const a of list) {
      const s = snoozeOf(terminalByAddress.get(a.address));
      if (s) snoozes.set(a.address, s);
    }
    this.wakeDue(list.filter(a => snoozes.has(a.address)).map(a => [a, snoozes.get(a.address)]), now);
    for (const k of this.snoozeMoved) if (!snoozes.has(k)) this.snoozeMoved.delete(k);
    for (const k of this.waking) if (!snoozes.has(k)) this.waking.delete(k);
    const isSnoozed = a => snoozes.has(a.address) && !this.waking.has(a.address);
    const snoozed = list.filter(isSnoozed).sort((x, y) => snoozes.get(x.address).until - snoozes.get(y.address).until);
    list = list.filter(a => !isSnoozed(a));

    const byPriority = sort.id === "priority";
    const children = descendants(all);
    const urgency = new Map();
    if (byPriority) for (const a of list) {
      let rank = this.rank(a);
      for (const { t: child } of children(a.address)) rank = Math.max(rank, RANK[kidStatus(child, this.listed)] ?? 0);
      urgency.set(a.address, rank);
    }
    const rankOf = a => urgency.get(a.address);
    if (byPriority) list = [...list].sort((x, y) => rankOf(y) - rankOf(x) || this.since(y) - this.since(x) || y.seq - x.seq);
    const pinned = list.filter(a => a.pinned);
    const rest = list.filter(a => !a.pinned);

    const withKids = (a, i, at = "", grouped = false, spaceGit) => {
      const subs = collapsed ? [] : children(a.address);
      const r = row(a, i, subs, at, grouped, spaceGit);
      const forced = subs.some(s => kidStatus(s.t, this.listed) === "blocked");
      if (helpersFolded(a.address) && !forced) return [r];
      return [r, ...subs.map(s => this.subRow(t, s, shown))];
    };

    const fold = (a, subs) => {
      const sts = subs.map(s => kidStatus(s.t, this.listed));
      const top = sts.reduce((m, s) => ((RANK[s] ?? 0) > (RANK[m] ?? 0) ? s : m), null);
      const forced = sts.includes("blocked");
      const open = forced || !helpersFolded(a.address);
      return div().id(`fold-${a.address}`).flex_none().flex().items_center().rounded(4).text_size(11)
        .when(open, el => el.size(18).justify_center())
        .when(!open, el => el.min_w(42).h(18).px(3).gap(3).justify_end())
        .text_color(open ? t.dim : (t[top] ?? t.dim))
        .when(!forced, el => el.cursor_pointer().hover(s => s.bg(t.hover).text_color(t.foreground))
          .on_click((_e, cx) => { cx.stop_propagation(); setHelpersFolded(a.address, open); cx.notify(); }))
        .when(!open, el => el.child(div().flex_1().text_right().child(String(subs.length))))
        .when(!forced, el => el.child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(11).flex_none()));
    };

    const row = (a, i, subs = [], at = "", grouped = false, spaceGit) => {
      const hk = at + a.address;
      const pic = icon(a.program, 16, t.foreground);
      if (collapsed) {
        return h_flex().id(`ag-${a.address}`).mt(2).h(26).px(8).flex_none().items_center().gap(4).hover(s => s.bg(t.hover))
          .on_click(() => run("pane.focus", { pane: a.pane }))
          .child(div().flex_1().min_w(0).whitespace_nowrap().text_right().text_color(t.muted).child(String(i + 1)))
          .child(h_flex().w(14).flex_none().items_center().justify_center().child(this.status(t, a)));
      }
      const idle = a.status === "idle" && !a.focused;
      const isPinned = a.pinned;
      const snooze = isSnoozed(a) ? snoozes.get(a.address) : null;
      const terminal = terminalByAddress.get(a.address);
      const pane = paneByID.get(a.pane);
      const tab = tabByID.get(a.tab);
      const tabName = tab?.name || a.program?.name || "Terminal";
      const paneName = ctx.multi.has(a.tab) ? paneLabel(pane, terminal, a.program) : oneLine(terminal?.labels?.[LABELS.paneName]);
      const firstLine = grouped ? paneName : paneName && paneName !== tabName ? `${tabName} · ${paneName}` : tabName;
      const title = terminalTitle(pane, a);
      const named = Boolean(tab?.name) && !grouped;
      const lead = named || !title ? firstLine : title;
      const other = lead === firstLine ? title : firstLine;
      const act = readActivity(terminal);
      const actText = act && act.phase !== "idle" ? summarizeActivity(act) : null;
      const tip = [actText, act?.streak > 0 ? `${act.streak} failures in a row` : null, other].filter(Boolean).join(" · ");
      const badge = badgeFor(terminal, ctx.gitFor(pane), spaceGit);
      const hovered = this.hovered === hk;
      const forced = subs.some(s => kidStatus(s.t, this.listed) === "blocked");
      return this.paneRow(t, ctx, { id: `ag-${hk}`, key: hk, pane: a.pane, tab: a.tab, terminal: a.address, grouped, tooltip: tip, focused: a.focused })
        .when(Boolean(pic), el => el.child(div().id(`agent-fold-${hk}`).size(16).flex_none()
          .when(subs.length > 0 && !forced, el => el.on_click((_e, cx) => {
            cx.stop_propagation(); setHelpersFolded(a.address, !helpersFolded(a.address)); cx.notify();
          })).when(!(hovered && a.address), el => el.child(pic))))
        .child(h_flex().flex_1().min_w(0).gap(5).items_center()
          .child(div().flex_1().min_w(0).truncate().text_color(idle || snooze ? t.muted : t.foreground)
            .child(snooze ? `${until(snooze.until, now)} · ${lead}` : lead))
          .when(act?.streak >= 2, el => el.child(div().flex_none().px(4).h(15).flex().items_center().rounded(4)
            .bg(t.ansi1 + "24").text_size(10).font_semibold().text_color(t.ansi1)
            .tooltip(`${act.streak} failures in a row`).child(`⚠ ${act.streak}`)))
          .when(Boolean(badge), el => el.child(this.badgePill(t, `badge-${hk}`, badge))))
        .when(subs.length > 0, el => el.child(fold(a, subs)))
        .when(hovered, el => el.child(div().absolute().right(6).top(0).bottom(0).flex().items_center()
          .child(snooze
            ? this.hoverButton(t, `wake-${hk}`, "x", "Wake now", () => this.wake(a.address))
            : this.hoverButton(t, `snooze-${hk}`, "clock", a.status === "blocked" ? "Needs you · Snooze" : "Snooze", () => openOverlay({
              mod: "shepherd-workspace", kind: "popup", width: 220, height: 150,
              props: { view: "agents", snoozeMenu: { address: a.address, status: a.status } },
            })))))
        .when(hovered && Boolean(a.address), el => el.child(this.pinOverlay(t, `ag-${hk}`, a.address, isPinned)))
        .child(h_flex().w(14).h(20).flex_none().items_center().justify_center().when(hovered, el => el.opacity(0))
          .child(this.status(t, a)));
    };

    const agentPane = new Set([...list, ...snoozed].map(a => a.pane).filter(Boolean));
    const isPinnedPane = p => Boolean(terminalByAddress.get(p.terminal)?.labels?.[LABELS.herdrPinned]);
    const termPanes = allPanes.filter(p => p.terminal && !agentPane.has(p.pane) && tabByID.has(p.tab));
    const item = a => ({ a, status: a.status });
    const draw = (it, i) => (it.head ? [this.tabHead(t, it.head, ctx, it.count)]
      : it.a ? withKids(it.a, i, it.at, it.grouped, it.spaceGit) : [this.terminalRow(t, it.p, ctx, it.at, it.grouped, it.spaceGit)]);
    const pinnedItems = [...pinned.map(a => ({ ...item(a), at: "pin:" })), ...termPanes.filter(isPinnedPane).map(p => ({ p, at: "pin:" }))];
    const address = it => it.a ? it.a.address : it.p.terminal;
    const saved = JSON.parse(localStorage.getItem("pins.order") ?? "[]");
    const positions = new Map(saved.map((id, i) => [id, i]));
    const position = it => positions.get(address(it)) ?? saved.length;
    pinnedItems.sort((a, b) => position(a) - position(b));
    const pins = pinnedItems.map(address);
    const movePin = (source, here) => {
      const order = [...pins];
      order.splice(here, 0, order.splice(order.indexOf(source), 1)[0]);
      localStorage.setItem("pins.order", JSON.stringify(order));
    };
    const drawPin = (it, i) => this.dragRow(t, `pin-drag-${pins[i]}`, null, pins, pins[i], draw(it, i), movePin);
    list = [...pinnedItems.filter(it => it.a).map(it => it.a), ...rest];
    setAgentOrder([...list, ...snoozed].map(a => a.address));

    const groups = pinnedItems.length ? [{ id: "pinned", label: "Pinned", status: null, members: pinnedItems }] : [];
    const spaceRows = [];

    if (byPriority) {
      for (const a of rest) {
        const r = rankOf(a) || RANK.idle;
        const id = `sec-${r}`;
        if (groups.at(-1)?.id === id) groups.at(-1).members.push(item(a));
        else groups.push({ id, label: SECTION[r], status: SECTION_STATUS[r], members: [item(a)] });
      }
      const terms = termPanes.filter(p => !isPinnedPane(p)).map(p => ({ p }));
      if (terms.length) groups.push({ id: "terminals", label: "Terminals", status: null, members: terms });
    } else {
      const byPane = new Map(list.map(a => [a.pane, a]));
      const placed = new Set();
      const ordered = this.sp.ordered(allSpaces, allPanes);
      const membersOf = (w, spaceGit) => (w.tabs ?? []).flatMap(tab => {
        const rows = (byTab.get(tab.id) ?? []).flatMap(p => {
          const a = byPane.get(p.pane);
          if (a) { placed.add(a.address); return [{ ...item(a), spaceGit }]; }
          return p.terminal && !agentPane.has(p.pane) ? [{ p, spaceGit }] : [];
        });
        if (!multi.has(tab.id) || rows.length === 0) return rows;
        return [{ head: tab, count: paneCount.get(tab.id) }, ...rows.map(it => ({ ...it, grouped: true }))];
      });
      const drawSpace = r => {
        const members = membersOf(r.w, r.g);
        const tabs = (r.w.tabs ?? []).map(tab => tab.id);
        const open = !this.folded.has(`sp-${r.w.id}`) && members.length > 0;
        return [
          this.spaceHeader(t, r, members.filter(it => !it.head)),
          ...(open ? [h_flex().flex_none().items_stretch().pl(12).gap(2)
            .child(div().w(2).flex_none().my(2).rounded(1).bg(this.avatarFill(t, r.w.id)).opacity(0.55))
            .child(v_flex().flex_1().min_w(0).children(members.map((it, i) => {
              const tab = it.head ? it.head.id : it.a ? it.a.tab : it.p.tab;
              const key = it.head ? `th-${it.head.id}` : it.a ? `ag-${it.a.address}` : `pane-${it.p.pane}`;
              return tab ? this.dragRow(t, `tab-drag-${key}`, r.w.id, tabs, tab, draw(it, i),
                (id, index) => run("tab.move", { id, index: index + 1 })) : draw(it, i);
            }).flat()))] : []),
        ];
      };
      const remote = this.sp.remotes(ordered);
      const shownMachines = remote.length ? this.sp.orderMachines([null, ...remote]) : [null];
      let machineIndex = 0;
      for (const m of shownMachines) {
        const mine = ordered.filter(r => (r.w.machine ?? null) === m);
        if (remote.length) {
          if (machineIndex > 0) spaceRows.push(div().h(1).mx(8).mt(2).flex_none().bg(t.border));
          spaceRows.push(this.machineHeader(t, m, shownMachines));
          machineIndex++;
          if (this.sp.foldedMachines.has(m)) { mine.forEach(r => membersOf(r.w)); continue; }
        }
        if (!mine.length && this.sp.loading(m)) spaceRows.push(div().id(`machine-loading-${m ?? "local"}`).h(28).flex_none().px(8).flex().items_center().text_size(12).text_color(t.dim).child("Loading…"));
        spaceRows.push(...mine.flatMap(drawSpace));
      }
      const others = rest.filter(a => !placed.has(a.address)).map(item);
      if (others.length) groups.push({ id: "elsewhere", label: "Elsewhere", status: null, members: others, counted: true, after: true });
    }
    if (snoozed.length) groups.push({ id: "snoozed", label: "Snoozed", status: null, members: snoozed.map(item), counted: true, after: true });

    const header = g => {
      const open = !this.folded.has(g.id);
      const top = g.members.reduce((m, a) => ((RANK[a.status] ?? 0) > (RANK[m] ?? 0) ? a.status : m), null);
      return h_flex().id(g.id).px(8).pt(4).h(26).flex_none().gap(6).items_center().text_size(11).font_medium()
        .cursor_pointer().hover(s => s.text_color(t.foreground))
        .on_click((_e, cx) => { open ? this.folded.add(g.id) : this.folded.delete(g.id); cx.notify(); })
        .child(div().truncate().text_color(t[g.status] ?? t.dim).child(g.label))
        .when(byPriority || g.counted || !open, el => el.child(div().text_color(t.dim).child(String(g.members.length))))
        .child(div().flex_1())
        .when(!open, el => el
          .when(!byPriority && top && top !== "idle", el => el.child(this.status(t, { status: top })))
          .child(svg("mods/workspace-chrome/chevron-right.svg").size(11).flex_none().text_color(t.dim)));
    };

    const rows = collapsed
      ? list.flatMap((a, i) => withKids(a, i))
      : [
        ...groups.filter(g => !g.after).flatMap(g => [header(g), ...(this.folded.has(g.id) ? [] : g.members.flatMap(g.id === "pinned" ? drawPin : draw))]),
        ...spaceRows,
        ...groups.filter(g => g.after).flatMap(g => [header(g), ...(this.folded.has(g.id) ? [] : g.members.flatMap(draw))]),
      ];

    return v_flex().size_full().min_h(0).bg(t.chrome).text_size(13)
      .when(rows.length === 0 && !collapsed, el => el.child(div().px(12).text_size(12).text_color(t.dim).child(byPriority
        ? "No agents or terminals yet. Agents show up here when they report their status. Older versions and agents inside tmux may not."
        : "No spaces yet.")))
      .child(v_flex().id("ag-list").flex_1().min_h(0).px(collapsed ? 0 : 8).pb(collapsed ? 0 : 14).overflow_y_scrollbar().mode("hover")
        .on_mouse_up("left", (_e, cx) => { this.pressed = null; this.over = null; this.machinePressed = undefined; this.machineOver = undefined; this.rowPressed = null; this.rowOver = null; cx.notify(); })
        .children(rows))
      .when(collapsed, el => el.child(h_flex().h(28).items_center().justify_center()
        .child(div().id("collapse").text_size(13).text_color(t.dim).hover(s => s.text_color(t.foreground)).on_click(toggleSidebar).child("»"))));
  }
}
