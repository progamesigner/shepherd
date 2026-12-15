// The foot of the Shepherd sidebar: the focused agent's quota as one line (an agent
// without quota shows only its icon; a plain terminal, or nothing focused, only the
// terminal icon), then Settings, Machines (add a machine) and Commands (the palette).
// Clicking the quota opens the Usage dialog: every account as a row of its windows, with
// resets and pace, filtered by provider and sorted by urgency. A click beside
// it or Esc closes it.
//
// Remaining quota is shown (100% = untouched), as the status line does. Pace compares
// what is used with how much of the window has gone by: well ahead of the clock runs
// out early. A card's bar marks how much of the window's time is left.

import { findNode, icon, inTime } from "./ui.js";
import * as host from "herdr";
import * as fs from "fs/promises";
import { screens, installed, openScreen } from "./screens.js";
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { agents, terminals, panes, focused, machines, spaces, run, theme, shared, setShared, openOverlay, closeOverlay, props, home, layout, updates } from "herdr";
import { keys as dataKeys } from "./data.js";
import { Usage, PROVIDERS, ORDER, running, providerOf, machineOf, reportFor, entries, who, left, elapsed, paceDelta, urgency } from "./usage.js";

const STALE_MS = 30 * 60000; // older numbers are marked as such

// The foot's buttons, as in jotyy/herdr-ovis-studio: Machines opens Herdr's shipped
// machine-add mod.
const ACTIONS = {
  settings: () => run("app.settings"),
  machines: () => run("mod.open", { name: "machine-add" }),
};

// What the foot shows for the focused pane: quota when supported, otherwise its live context.
function pathLabel(path) {
  if (!path) return "";
  const h = home();
  if (h && path.replace(/[\\/]+$/, "") === h.replace(/[\\/]+$/, "")) return "~";
  const clean = path.replace(/[\\/]+$/, "");
  return clean.split(/[\\/]/).at(-1) || path;
}

function subject(list, terms, active, ps) {
  const f = focused();
  if (!f) return { terminal: true, label: "Terminal", cwd: null };
  const pane = f.pane ? ps.find((p) => p.pane === f.pane) : null;
  const address = pane?.terminal ?? f.terminal ?? f.agent;
  const index = address ? terms.findIndex(t => t.address === address) : -1;
  const terminal = terms[index], own = terminal && reportFor(terminal, index).entry;
  if (own) return { entry: list.find((e) => e.key === own.key) ?? own };
  const agent = address && (active.find((a) => a.address === address)
    ?? { ...terminal, address, program: pane?.program });
  const program = agent?.program ?? pane?.program;
  const cwd = pane?.cwd ?? f.cwd ?? terminal?.cwd ?? null;
  const name = program?.name || "Terminal";
  const label = [name, pathLabel(cwd)].filter(Boolean).join(" · ");
  const provider = providerOf(agent);
  if (provider) {
    const m = machineOf(address);
    const same = list.find((e) => e.provider === provider && e.machines?.includes(m));
    return same ? { entry: same } : { provider, machine: m, program, cwd, label };
  }
  if (program?.icon && !program.shell) return { program, cwd, label };
  return { terminal: true, program, cwd, label };
}

function ago(ms, now) {
  const m = Math.round((now - ms) / 60000);
  return m < 1 ? "just now" : m < 60 ? `${m}m ago` : m < 48 * 60 ? `${Math.round(m / 60)}h ago` : `${Math.round(m / 1440)}d ago`;
}

const leftColor = (t, l) => (l === null ? t.dim : l <= 10 ? t.blocked : l <= 50 ? t.ansi3 ?? t.working : t.accent);

function pace(w, span, now) {
  const e = elapsed(w, span, now);
  if (e === null || typeof w.used !== "number") return null;
  const d = w.used - e * 100;
  return d > 10 ? "ahead of pace" : d < -10 ? "under pace" : "on pace";
}

// A plain shell's badge, as the Shepherd sidebar draws it.
const terminalIcon = (t, size) => div().size(size).flex_none().flex().items_center().justify_center()
  .rounded(3).border(1.5).border_color(t.input ?? t.border).text_size(size * 0.47).font_bold().text_color(t.dim).child(">_");

export default class Quota extends View {
  init(_props, cx) {
    if (props()?.all) {
      this.expanded = new Set();
      this.handle = cx.focus_handle();
      try {
        const saved = JSON.parse(localStorage.getItem("usage.view") ?? "{}");
        this.filter = saved.filter ?? "all";
        this.sort = saved.sort ?? "urgent";
      } catch {
        this.filter = "all";
        this.sort = "urgent";
      }
      this.handle.focus(); // Esc, and the filter keys stay out of the terminal below
      cx.timer.every(60000, (cx) => cx.notify()); // ages and resets move on their own
      return;
    }
    this.usage = new Usage(cx);
    this.screens = [];
    cx.spawn(async (cx) => {
      for (const screen of screens) {
        if (screen.button === "foot" && await installed(screen, host, fs.exists)) {
          this.screens.push(screen);
          cx.notify();
        }
      }
    });
  }

  // The provider's program icon from a running agent, else its initial.
  providerIcon(t, provider, size) {
    const p = this.icons.get(provider);
    if (p?.icon) return icon(p, size, t.foreground);
    return div().size(size).flex_none().flex().items_center().justify_center().text_size(size * 0.6).font_bold().text_color(t.foreground)
      .child((PROVIDERS[provider]?.name ?? provider)[0]?.toUpperCase() ?? "?");
  }

  // The foot's one line: icon, then what each window has left as a short bar.
  compact(t, e) {
    const mini = (id, label, w) => {
      const u = left(w);
      return h_flex().id(id).flex_1().min_w(0).gap(5).items_center().text_size(11)
        .child(div().min_w(14).flex_none().text_color(t.dim).child(label))
        // Only the bar shrinks; labels and percentages keep their space.
        .child(div().relative().flex_1().min_w(0).h(4).rounded(2).bg(t.border).overflow_hidden()
          .child(div().absolute().left(0).top(0).h_full().w(`${u ?? 0}%`).rounded(2).bg(leftColor(t, u))))
        .child(div().w(30).flex_none().text_right().text_color(leftColor(t, u)).child(u === null ? "–" : `${Math.round(u)}%`));
    };
    // Windows with a short name first; else (only a model's own limits, say) the first ones.
    const named = e.windows.filter((w) => w.short);
    const shown = (named.length ? named : e.windows).slice(0, 2);
    return h_flex().w_full().gap(10).items_center().min_w(0).overflow_hidden()
      .child(this.providerIcon(t, e.provider, 14))
      .children(shown.map((w) => mini(`${e.key}-${w.id}`, w.short ?? w.label, w)))
      .when(e.provider === "antigravity" && e.windows.length > shown.length, (el) =>
        el.child(div().flex_none().text_size(10).text_color(t.dim).child(`+${e.windows.length - shown.length}`)));
  }

  saveView() {
    try { localStorage.setItem("usage.view", JSON.stringify({ filter: this.filter, sort: this.sort })); } catch {}
  }

  // One window's cell: its label and reset over a bar (marked where the window's time is)
  // and what is left.
  cell(t, id, w, now) {
    const u = left(w);
    const gone = elapsed(w, w.span, now);
    const mark = gone === null ? null : 1 - gone;
    const resets = inTime(w.resets, now);
    const d = paceDelta(w, now);
    const early = d !== null && d > 10;
    return v_flex().id(id).flex_1().min_w(0).gap(3)
      .tooltip(w.rolled ? "Window reset · awaiting update" : u === null ? `${w.label}: no data` : `${w.label}: ${Math.round(u)}% left${resets ? ` · resets in ${resets}` : w.rolled ? " · window reset" : ""}${mark !== null ? ` · ${Math.round(mark * 100)}% of the window's time left` : ""}${d !== null ? ` · ${pace(w, w.span, now)}` : ""}`)
      .child(h_flex().gap(4).items_center().text_size(10.5)
        .child(div().flex_none().font_medium().text_color(t.muted).child(w.label))
        .child(div().flex_1().min_w(0).truncate().text_right().text_color(t.dim).child(w.rolled ? "Awaiting update" : resets ? `↻ ${resets}` : "")))
      .child(h_flex().gap(6).items_center()
        .child(div().relative().flex_1().min_w(0).h(6).rounded(3).bg(t.border)
          .child(div().h_full().w(`${u ?? 0}%`).rounded(3).bg(leftColor(t, u)))
          .when(mark !== null, (el) => el.child(div().absolute().top(-2).bottom(-2).w(2).rounded(1).bg(t.foreground).opacity(0.55).left(`${mark * 100}%`))))
        .child(div().w(34).flex_none().text_right().text_size(12).font_semibold().text_color(u === null ? t.dim : early ? t.blocked : t.foreground)
          .child(u === null ? "–" : `${Math.round(u)}%`)));
  }

  // One account: who and which plan, then a cell per window; click to see more.
  accountRow(t, e, now) {
    const stale = now - e.at > STALE_MS;
    const open = this.expanded.has(e.key);
    const name = e.account?.email || e.account?.name || who(e);
    const plan = e.plan ?? PROVIDERS[e.provider]?.name ?? e.provider;
    const org = e.account?.org;
    const where = (e.machines ?? []).map((m) => m || "this computer").join(", ");
    const windowRows = [];
    for (let i = 0; i < e.windows.length; i += 2) {
      windowRows.push(e.windows.slice(i, i + 2));
    }
    const fact = (label, value) => h_flex().gap(8).text_size(11).child(div().w(80).flex_none().text_color(t.dim).child(label)).child(div().flex_1().min_w(0).text_color(t.muted).child(value));
    return v_flex().id(`acct-${e.key}`).flex_none().rounded(8).px(10).py(8).gap(8)
      .when(open, (el) => el.bg(t.raised ?? t.hover))
      .hover((s) => s.bg(t.hover))
      .cursor_pointer()
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => {
        open ? this.expanded.delete(e.key) : this.expanded.add(e.key);
        cx.notify();
      })
      .child(h_flex().gap(12).items_start().min_w(0)
        .child(div().size(28).flex_none().rounded(7).bg(t.hover).flex().items_center().justify_center().child(this.providerIcon(t, e.provider, 16)))
        .child(v_flex().w(190).flex_none().min_w(0).gap(1).tooltip(`${plan} · ${name}`)
          .child(div().min_w(0).truncate().text_size(12.5).font_semibold().text_color(t.foreground).child(plan))
          .child(h_flex().gap(6).items_center().min_w(0)
            .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.muted).child(name))
            .child(div().flex_none().text_size(10.5).text_color(stale ? t.blocked : t.dim).child(ago(e.at, now)))))
        .child(v_flex().flex_1().min_w(0).gap(8)
          .when(!e.windows.length, (el) => el.child(div().text_size(11).text_color(t.dim).child("No limits reported")))
          .children(windowRows.map((windows) =>
            h_flex().w_full().gap(12)
              .children(windows.map((w) => this.cell(t, `${e.key}-${w.id}`, w, now)))
              .when(windows.length === 1, (row) => row.child(div().flex_1().min_w(0)))))))
      .when(open, (el) => el.child(v_flex().pl(40).gap(3)
        .when(Boolean(org && org !== name), (el) => el.child(fact("Organization", org)))
        .child(fact("Machines", where || "—"))
        .child(fact("Source", e.source === "usage endpoint" ? "Usage API" : e.source ?? "—"))));
  }

  // The Usage dialog: a title bar, filters, the most urgent window, then the accounts.
  usageWindow(t, list, now) {
    const stop = (_e, cx) => cx.stop_propagation();
    const counts = new Map();
    for (const e of list) counts.set(e.provider, (counts.get(e.provider) ?? 0) + 1);
    if (this.filter !== "all" && !counts.has(this.filter)) this.filter = "all";
    const shown = list.filter((e) => this.filter === "all" || e.provider === this.filter);
    const scored = shown.map((e) => ({ e, u: urgency(e, now) }))
      .sort((a, b) => (a.u?.score ?? Infinity) - (b.u?.score ?? Infinity));
    const rows = this.sort === "urgent" ? scored.map(x => x.e) : shown;
    const top = scored.find(({ e, u }) => u && now - e.at <= STALE_MS
      && (u.left <= 10 || paceDelta(u.w, now) > 10));
    const stale = shown.filter(e => now - e.at > STALE_MS).length;
    const status = shared(dataKeys.status);
    const recent = status && now - status.at < 60000;
    const summary = recent ? status.message : [
      `${shown.length} account${shown.length === 1 ? "" : "s"}`, stale && `${stale} stale`,
    ].filter(Boolean).join(" · ");
    const chip = (id, label, n) => {
      const on = this.filter === id;
      return h_flex().id(`chip-${id}`).h(24).px(9).gap(5).flex_none().items_center().rounded(12)
        .border(1).border_color(on ? t.accent : t.border).bg(on ? t.accent + "1f" : t.popover)
        .text_size(11.5).text_color(on ? t.foreground : t.muted).cursor_pointer()
        .hover((s) => s.bg(t.hover))
        .on_mouse_down("left", stop)
        .on_click((_e, cx) => { this.filter = id; this.saveView(); cx.notify(); })
        .when(id !== "all", (el) => el.child(this.providerIcon(t, id, 12)))
        .child(label)
        .child(div().text_color(t.dim).child(String(n)));
    };
    const iconButton = (id, tip, child, action) => div().id(id).size(26).flex_none().flex().items_center().justify_center().rounded(6)
      .text_color(t.dim).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground)).tooltip(tip)
      .on_mouse_down("left", stop).on_click((_e, cx) => action(cx)).child(child);
    const providerOrder = ORDER.filter((p) => counts.has(p));
    const topLeft = top && top.u.left;
    const topPace = top && paceDelta(top.u.w, now);
    return v_flex()
      .id("usage")
      .size_full()
      .bg(t.popover)
      .track_focus(this.handle)
      .on_key_down((e) => { if (e.key === "escape") closeOverlay(props().overlay); })
      .child(h_flex().h(44).flex_none().px(14).gap(10).items_center().border_b(1).border_color(t.border)
        .child(div().text_size(14).font_semibold().text_color(t.foreground).child("Usage"))
        .child(div().flex_1().min_w(0).truncate().text_size(11.5)
          .text_color((recent ? status.failures.length : stale) ? t.blocked : t.dim)
          .when(Boolean(recent && status.failures.length), el => el.tooltip(status.failures.join("\n")))
          .child(summary))
        .child(iconButton("usage-refresh", "Refresh usage", svg("mods/shepherd-quota/icons/refresh.svg").size(14)
          .text_color(recent && status.busy ? t.border : t.dim), (cx) => {
          if (recent && status.busy) return;
          setShared(dataKeys.refresh, Math.max(Date.now(), (shared(dataKeys.refresh) ?? 0) + 1));
          cx.notify();
        }))
        .child(iconButton("usage-close", "Close", svg("mods/shepherd-quota/icons/x.svg").size(14), () => closeOverlay(props().overlay))))
      .child(h_flex().flex_none().px(14).py(10).gap(6).items_center().flex_wrap()
        .child(chip("all", "All", list.length))
        .children(providerOrder.map((p) => chip(p, PROVIDERS[p].name, counts.get(p))))
        .child(div().flex_1())
        .child(h_flex().id("usage-sort").h(24).px(8).gap(4).flex_none().items_center().rounded(6).text_size(11.5).text_color(t.muted)
          .cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_mouse_down("left", stop)
          .on_click((_e, cx) => { this.sort = this.sort === "urgent" ? "provider" : "urgent"; this.saveView(); cx.notify(); })
          .child(this.sort === "urgent" ? "Most urgent" : "By provider")
          .child(svg("mods/shepherd-quota/icons/arrow-up-down.svg").size(12))))
      .when(Boolean(top), (el) => el.child(h_flex().flex_none().mx(14).mb(8).px(10).py(7).gap(8).items_center().rounded(8)
        .bg(t.blocked + "10").border(1).border_color(t.blocked + "33").text_size(11.5)
        .id("usage-warning").cursor_pointer().tooltip("Show account details")
        .on_mouse_down("left", stop)
        .on_click((_e, cx) => {
          this.filter = top.e.provider;
          this.sort = "urgent";
          this.expanded.add(top.e.key);
          cx.notify();
        })
        .child(this.providerIcon(t, top.e.provider, 14))
        .child(div().flex_none().font_medium().text_color(t.foreground).child(`${top.u.w.label} ${Math.round(topLeft)}% left`))
        .child(div().flex_1().min_w(0).truncate().text_color(t.muted)
          .child(`${top.e.plan || PROVIDERS[top.e.provider].name} · ${who(top.e)}`))
        .child(div().flex_none().text_color(t.muted).child([
          topLeft > 0 && topPace > 10 && "May run out early",
          top.u.w.resets && `↻ ${inTime(top.u.w.resets, now)}`,
        ].filter(Boolean).join(" · ")))))
      .child(v_flex().id("usage-list").flex_1().min_h(0).px(6).pb(10).gap(2).overflow_y_scrollbar()
        .when(list.length === 0, (el) => el.child(div().p(10).text_size(12).text_color(t.dim).child("No usage yet. Claude Code and Antigravity report it through shepherd report in their status line; Codex, Copilot and OpenCode Go are asked on the machine they run on.")))
        .children(this.sort === "urgent" || this.filter !== "all"
          ? rows.map((e) => this.accountRow(t, e, now))
          : providerOrder.flatMap((p) => [
            div().flex_none().px(10).pt(8).pb(2).text_size(10.5).font_medium().text_color(t.dim).child(PROVIDERS[p].name.toUpperCase()),
            ...rows.filter((e) => e.provider === p).map((e) => this.accountRow(t, e, now)),
          ])));
  }

  footButton(t, id, tip, iconPath, label, action) {
    return h_flex().id(id).h(28).px(label ? 8 : 0).when(!label, (el) => el.w(28).justify_center()).gap(8).flex_none().items_center().rounded(6)
      .text_size(12.5).text_color(t.muted).cursor_pointer()
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .tooltip(tip)
      .on_click(() => action())
      .child(svg(iconPath).size(15))
      .when(Boolean(label), (el) => el.child(label));
  }

  machineMenu(t) {
    const close = () => closeOverlay(props().overlay);
    const all = spaces(), active = all.find((space) => space.active)?.machine ?? null;
    const byMachine = new Map([[null, null]]);
    for (const space of all) {
      const name = space.machine ?? null;
      if (!byMachine.get(name) || space.active) byMachine.set(name, space);
    }
    for (const machine of machines()) if (machine.name && !byMachine.has(machine.name)) byMachine.set(machine.name, null);
    const choices = [...byMachine].sort(([a], [b]) => a === null ? -1 : b === null ? 1 : a.localeCompare(b));
    const row = (id, label, icon, checked, action) => h_flex().id(id).h(28).px(8).gap(8).flex_none().items_center().rounded(6)
      .text_size(12.5).text_color(t.muted).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click(action)
      .child(svg(`mods/workspace-chrome/${icon}.svg`).size(14).flex_none())
      .child(div().flex_1().min_w(0).truncate().child(label))
      .when(checked, (el) => el.child(svg("mods/workspace-chrome/check.svg").size(14).flex_none()));
    return v_flex().id("machine-menu").size_full().min_h(0).p(5).gap(1).bg(t.popover).text_size(12.5)
      .on_key_down((e) => { if (e.key === "escape") close(); })
      .children([
        ...choices.map(([name, space]) => row(`machine-choice-${name ?? "local"}`, name ?? "This computer", name ? "server" : "monitor", name === active, () => {
          close();
          if (space) run("space.select", { id: space.id });
          else run("space.new", { machine: name ?? "" });
        })),
        div().h(1).mx(4).my(3).flex_none().bg(t.border),
        row("machine-add", "Add machine", "plus", false, () => { close(); ACTIONS.machines(); }),
        row("machine-manage", "Manage machines", "settings", false, () => { close(); run("app.settings", { section: "machines" }); }),
      ]);
  }

  machineButton(t, narrow) {
    const all = spaces(), machine = all.find((space) => space.active)?.machine ?? null;
    const count = new Set([null, ...all.map((space) => space.machine ?? null), ...machines().map((item) => item.name).filter(Boolean)]).size;
    return h_flex().id("machines").h(28).min_w(0).gap(7).items_center().rounded(6)
      .when(narrow, (el) => el.w(22).flex_none().justify_center())
      .when(!narrow, (el) => el.flex_1().px(8))
      .text_size(12.5).text_color(t.muted).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
      .tooltip(machine ?? "This computer")
      .on_click(() => openOverlay({ mod: "shepherd-quota", kind: "popup", width: 240, height: Math.min(360, 79 + count * 29), props: { machineMenu: true } }))
      .child(svg(`mods/workspace-chrome/${machine ? "server" : "monitor"}.svg`).size(14).flex_none())
      .when(!narrow, (el) => el.child(div().flex_1().min_w(0).truncate().child(machine ?? "This computer"))
        .child(svg("mods/workspace-chrome/chevron-down.svg").size(12).flex_none()));
  }

  openAll(count) {
    openOverlay({ mod: "shepherd-quota", kind: "dialog", width: 640, height: Math.min(680, 150 + Math.max(1, count) * 58), props: { all: true } });
  }

  render(cx) {
    const t = theme();
    const now = Date.now();
    if (props()?.machineMenu) return this.machineMenu(t);
    const terms = terminals(), active = agents(), ps = panes();
    const list = entries(now, terms);
    const all = props()?.all, focus = all ? null : subject(list, terms, active, ps);
    const wanted = new Set(all ? list.map(e => e.provider) : [focus.entry?.provider ?? focus.provider].filter(Boolean));
    this.icons = new Map();
    if (wanted.size) for (const a of running(terms, active, ps)) {
      if (!a.program?.icon) continue;
      for (const id of wanted) if (PROVIDERS[id]?.is(a)) {
        this.icons.set(id, a.program);
        wanted.delete(id);
      }
      if (!wanted.size) break;
    }
    if (all) return this.usageWindow(t, list, now);
    this.usage.update(cx);
    // The rail (a sidebar under 160 px): the quota's icon, then the buttons side by side.
    const narrow = (findNode(layout(), "sidebar")?.size?.px ?? 268) < 160;
    const settings = this.footButton(t, "settings", "Settings", "mods/shepherd-quota/icons/settings.svg", null, ACTIONS.settings).relative()
      .when(narrow, (el) => el.w(22))
      .when(Boolean(updates()?.app?.ready), (el) => el.child(div().absolute().top(4).right(4).size(5).rounded_full().bg(t.accent)));
    const line = narrow ? h_flex().flex_1().justify_center().child(focus.entry ? this.providerIcon(t, focus.entry.provider, 14) : focus.provider ? (icon(focus.program, 14, t.foreground) ?? this.providerIcon(t, focus.provider, 14)) : terminalIcon(t, 14))
      : focus.entry ? div().flex_1().min_w(0).child(this.compact(t, focus.entry))
      : focus.provider ? h_flex().flex_1().min_w(0).gap(8).items_center()
        .child(icon(focus.program, 14, t.foreground) ?? this.providerIcon(t, focus.provider, 14))
        .child(div().min_w(0).truncate().text_size(11).text_color(t.dim).child("Waiting for quota"))
      : h_flex().flex_1().min_w(0).gap(8).items_center()
        .child(focus.program?.icon && !focus.program.shell ? icon(focus.program, 14, t.foreground) : terminalIcon(t, 14))
        .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(focus.label || "Terminal"));
    const tooltip = focus.entry ? `Usage of every account${now - focus.entry.at > STALE_MS ? ` · stale data, updated ${ago(focus.entry.at, now)}` : ""}`
      : focus.provider ? (this.usage.errors.get(`${focus.machine}|${focus.provider}`)
        || (PROVIDERS[focus.provider].fallback ? "Waiting for quota data" : `Waiting for quota data from ${PROVIDERS[focus.provider].app}'s status line`))
      : `No quota source · ${focus.label || "Terminal"}${focus.cwd ? ` · ${focus.cwd}` : ""}`;
    return v_flex()
      .id("foot")
      .size_full()
      .px(8)
      .py(4)
      .justify_end()
      .bg(t.chrome)
      .border_t(1)
      .border_color(t.border)
      .shadow_md()
      .when(narrow, (el) => el.px(0))
      .child(h_flex()
        .id("quota")
        .h(28)
        .px(narrow ? 0 : 8)
        .flex_none()
        .items_center()
        .rounded(6)
        .cursor_pointer()
        .hover((s) => s.bg(t.hover))
        .tooltip(tooltip)
        .on_click(() => this.openAll(list.length))
        .child(line))
      .child(h_flex().h(28).flex_none().items_center().gap(2).when(narrow, (el) => el.justify_center())
        .child(this.machineButton(t, narrow))
        .children(this.screens.map(s => this.footButton(t, s.id, s.title, s.icon, null,
          () => openScreen(s.id, host, fs.exists)).when(narrow, (el) => el.w(22))))
        .child(settings));
  }
}
