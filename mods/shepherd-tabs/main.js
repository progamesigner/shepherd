// Shepherd's active-space toolbar, compact tab picker, Project panel and agent chat controls.
import { findNode } from "./ui.js";
import * as host from "herdr";
import * as fs from "fs/promises";
import { panelItems } from "./panels.js";
import { screens, installed, openScreen } from "./screens.js";
import { View, div, svg, image } from "gpui-kit";
import { Button, h_flex, v_flex, ScrollHandle, HoverCard } from "gpui-base";
import { spaces, panes, terminals, layoutOptions, checking, run, openOverlay, closeOverlay, props, theme, window, shared, setShared, layout, settings, nextCommand } from "herdr";
import { WARN_AT, header, meter, contextCard, folder, prPill } from "./card.js";
import { SIDEBAR, DEFAULT_SIDEBAR_WIDTH, expanded, railWidth, sidebarMode, sidebarWidthKey, resizeSidebar, rememberWidth, toggleSidebar, hideSidebar, showSidebar } from "./sidebar.js";


const maestroInstalled = () => installed({ mod: "maestro" }, host, fs.exists);

// Same as the agents mod: drops a status glyph, keeps a leading bracket or quote.
const clean = (s) => (s ?? "").replace(/^[^\p{L}\p{N}\p{Ps}\p{Pi}]+/u, "").replace(/^\[ [!.] \] /, "").trim();
// Chat mode (shepherd-chat): shared(CHATS)[tab] is the terminal a tab shows as a chat; the
// layout's `conversation` stack then shows `chat-page` instead of the tab (`main`).
const CHATS = "shepherd.chat";
// The agents chat mode reads: Claude Code, Codex, Copilot CLI, Antigravity CLI and OpenCode.
const CHAT_AGENT = /claude|codex|copilot|antigravity|\bagy\b|opencode/i;
const isChatAgent = (p) => Boolean(p?.terminal) && [p.app, p.program?.key, p.program?.name].some((v) => typeof v === "string" && CHAT_AGENT.test(v));

// A tab Herdr named (unnamed, or after its program) follows its agent's live
// title, as the agents list does; a name the person gave stays.
function label(tab, lead) {
  const prog = lead?.program?.name;
  const base = tab.named ? tab.name : prog ?? "Terminal";
  if (!lead?.program?.agent) return base;
  const live = clean(lead.title);
  // clean() would strip a path's leading ~ or /: test the title with only its status glyph gone.
  const path = /^[~/]|^[A-Za-z]:\\/.test((lead.title ?? "").replace(/^[^\p{L}\p{N}~/]+/u, ""));
  const telling = live && live !== lead.terminal && live !== prog && !path && !live.includes("@") && live.toLowerCase() !== lead.program.key;
  return (tab.name === prog || !tab.named) && telling ? live : base;
}

// A lone pane has no header unless the layout shows one: the tab bar says what it would.
function loneHeader(all, tab) {
  if (layoutOptions()?.lone_header === "show") return null;
  const here = all.filter(p => p.tab === tab);
  if (here.length !== 1) return null;
  const pane = here[0], address = pane.terminal;
  const term = terminals().find(t => t.address === address);
  const name = pane.name || term?.labels?.["shepherd.pane-name"] || pane.program?.name || "Terminal";
  return { ...header(pane, term), name, id: address?.split("/").pop() ?? "" };
}

// The focused pane's branch, with the sidebar's counts when its space sits on the same branch.
function gitChip(t, pane, space) {
  if (!pane?.branch) return null;
  const g = shared("shepherd.spaces.git")?.[space?.id];
  const same = g?.branch === pane.branch ? g : null;
  const ahead = same?.ahead ?? 0, behind = same?.behind ?? 0, dirty = same?.dirty ?? 0;
  const tip = [pane.branch, ahead && `${ahead} ahead`, behind && `${behind} behind`, dirty && `${dirty} changed files`].filter(Boolean).join(" · ");
  const count = (id, glyph, n, color) => h_flex().id(id).flex_none().gap(2).items_center().text_color(color)
    .child(div().text_size(10).child(glyph)).child(div().child(String(n)));
  return h_flex().id("tab-git").flex_none().max_w(240).h(22).pl(6).pr(8).gap(7).items_center().rounded(11)
    .bg(t.hover).text_size(11.5).tooltip(tip)
    .child(h_flex().min_w(0).gap(5).items_center().text_color(t.muted)
      .child(svg("mods/shepherd-project/history/icons/branch.svg").size(12).flex_none().text_color(t.dim))
      .child(div().min_w(0).truncate().font_medium().child(pane.branch)))
    .when(ahead > 0, el => el.child(count("tab-git-ahead", "↑", ahead, t.ansi2)))
    .when(behind > 0, el => el.child(count("tab-git-behind", "↓", behind, t.ansi4)))
    .when(dirty > 0, el => el.child(h_flex().id("tab-git-dirty").flex_none().gap(4).items_center().text_color(t.ansi3)
      .child(div().size(6).rounded(3).bg(t.ansi3)).child(div().child(String(dirty)))));
}

function quota(t, { ctx: used, session, acct, tight, name, id }) {
  return HoverCard.new("tab-quota").anchor("top_right").open_delay(250)
    .trigger(h_flex().id("tab-quota-t").flex_none().h(18).px(6).gap(6).items_center().rounded(5)
      .border_1().border_color(t.border).text_size(11).text_color(used >= WARN_AT ? t.ansi1 : t.muted)
      .when(used !== null, el => el.child(meter(t, used, 28)).child((used >= WARN_AT ? "⚠ " : "") + used + "%"))
      .children(tight.map(w => div().text_color(w.left < 20 ? t.ansi1 : t.foreground).child(w.label + " ⚠ " + w.left + "% left"))))
    .content(contextCard(t, name, id, session, acct, Date.now()));
}

function shownPanel(panel, body) {
  return panel && !panel.hidden ? body?.active ?? null : null;
}

function savedPanels() {
  try {
    const panels = JSON.parse(localStorage.getItem("panels") ?? "{}");
    // Files, Changes and Graph, saved before they joined, all mean the Project panel now.
    if (panels && typeof panels === "object" && !Array.isArray(panels))
      return Object.fromEntries(Object.entries(panels).map(([k, v]) => [k, ["files", "changes", "graph", "history"].includes(v) ? "project" : v]));
  } catch {}
  return {};
}

export default class Tabs extends View {
  init(_props, cx) {
    this.pressed = this.over = null;
    // Opened as the compact picker for tabs in the active space.
    if (props()?.ids) {
      const ids = props().ids;
      const active = spaces().find(space => space.active)?.tabs?.find(tab => tab.active)?.id;
      this.menu = { ids, at: Math.max(0, ids.indexOf(active)), focus: cx.focus_handle(), scroll: ScrollHandle.new() };
      this.menu.focus.focus();
      return;
    }
    if (checking()) return;
    const refresh = async cx => {
      const present = await maestroInstalled().catch(() => false);
      const available = [];
      for (const screen of screens) {
        if (await installed(screen, host, fs.exists).catch(() => false)) available.push(screen);
      }
      this.screens = available;
      this.maestroInstalled = present;
      cx.notify();
    };
    cx.spawn(async cx => {
      await refresh(cx);
      try {
        while ((await host.watchFolder(host.appHome() + "/mods")).length) await refresh(cx);
      } catch {
        cx.timer.every(5000, cx => cx.spawn(refresh));
      }
    });
    // `shepherd-tabs.chat` (keys.json): the shown tab between Chat and Terminal.
    cx.spawn(async (cx) => {
      for (;;) {
        const command = await nextCommand();
        if (command === "chat") this.toggleChat();
        else if (command === "swarm") await this.toggleMaestro();
        else await openScreen(command, host, fs.exists);
        cx.notify();
      }
    });
  }

  // The shown tab's agent: the one its chat shows, else the focused pane, else its first.
  chatTarget() {
    const space = spaces().find((p) => p.active);
    const tab = space?.tabs?.find((c) => c.active)?.id;
    if (!tab) return null;
    const mine = panes().filter((p) => p.tab === tab && isChatAgent(p));
    const chats = shared(CHATS) ?? {};
    const pane = mine.find((p) => p.terminal === chats[tab]) ?? mine.find((p) => p.focused) ?? mine[0];
    return pane ? { tab, pane, chat: chats[tab] === pane.terminal } : null;
  }

  setChat(tab, terminal) {
    const chats = { ...(shared(CHATS) ?? {}) };
    if (terminal) chats[tab] = terminal;
    else delete chats[tab];
    // Tabs that are gone, or whose terminal is gone, drop out.
    const live = new Set(panes().map((p) => `${p.tab} ${p.terminal}`));
    for (const [k, v] of Object.entries(chats)) if (!live.has(`${k} ${v}`)) delete chats[k];
    setShared(CHATS, chats);
  }

  toggleChat(to) {
    const target = this.chatTarget();
    if (!target) return;
    const chat = to === undefined ? !target.chat : to === "chat";
    if (chat === target.chat) return;
    this.setChat(target.tab, chat ? target.pane.terminal : null);
    if (!chat) run("pane.focus", { pane: target.pane.pane });
  }

  // The stack shows the chat while the shown tab has one; a select waits a moment to land.
  syncChat(root) {
    const stack = findNode(root, "conversation");
    if (!stack) return;
    const target = this.chatTarget();
    const want = target?.chat ? "chat-page" : "main";
    if (stack.active === want) { this.chatPending = null; return; }
    if (this.chatPending?.want === want && Date.now() < this.chatPending.until) return;
    this.chatPending = { want, until: Date.now() + 1000 };
    run("layout.select", { stack: "conversation", child: want });
  }

  savePanel(space, value) {
    const panels = savedPanels();
    if (checking() || panels[space] === value) return;
    localStorage.setItem("panels", JSON.stringify({ ...panels, [space]: value }));
  }

  showPanel(value, cx) {
    const pending = { want: value };
    this.pending = pending;
    // The commands and a reset can both land before the next paint.
    cx.timer.after(1000, cx => {
      if (this.pending !== pending) return;
      this.pending = null;
      cx.notify();
    });
    if (value) {
      run("layout.select", { stack: "panel-body", child: value });
      run("layout.show", { id: "panel" });
    } else {
      run("layout.hide", { id: "panel" });
    }
  }

  choosePanel(space, value, cx) {
    if (space) this.savePanel(space.id, value);
    this.showPanel(value, cx);
  }

  syncSidebar(sidebar) {
    const previous = this.sidebarMode;
    const mode = this.sidebarMode = sidebarMode();
    if (!sidebar) return;

    const width = sidebar.size?.px ?? DEFAULT_SIDEBAR_WIDTH;
    // Only on a switch from rail, or while hidden: a visible sidebar being dragged narrow is the user's.
    if (mode === "hide" && !expanded(width) && (previous === "rail" || sidebar.hidden)) {
      if (previous === "rail" && !sidebar.hidden) hideSidebar();
      const remembered = shared(sidebarWidthKey());
      resizeSidebar(expanded(remembered) ? remembered : DEFAULT_SIDEBAR_WIDTH);
    } else if (mode === "rail" && previous === "hide" && sidebar.hidden) {
      if (expanded(width)) setShared(sidebarWidthKey(), width);
      resizeSidebar(railWidth());
      showSidebar();
    }
  }

  // The first space follows the saved layout clicks. Only a space switch
  // restores a panel from the tab row's own store.
  syncPanel(space, panel, body, enabled, cx) {
    if (!space || !panel) return;
    const now = shownPanel(panel, body);
    const stored = savedPanels()[space.id];
    if (space.id !== this.space) {
      const switching = this.space !== undefined;
      this.space = space.id;
      this.pending = null;
      const want = enabled.includes(stored) ? stored : null;
      if (switching && want !== now) {
        this.showPanel(want, cx);
        return;
      }
    }
    if (this.pending && this.pending.want !== now) return;
    this.pending = null;
    // Keep choices for panels available in a different composition.
    if (now !== null || typeof stored !== "string" || enabled.includes(stored)) {
      this.savePanel(space.id, now);
    }
  }

  async toggleMaestro() {
    try {
      if (await maestroInstalled()) {
        await run("layout.toggle", { id: "maestro" });
      } else {
        host.notify({ title: "Maestro", body: "Install the maestro mod to open the sidebar.", level: "info" });
      }
    } catch (error) {
      host.notify({ title: "Maestro", body: String(error), level: "error" });
    }
  }

  renderMenu(t) {
    const close = () => closeOverlay(props().overlay);
    const allPanes = panes();
    const space = spaces().find(s => s.active);
    const tabs = (space?.tabs ?? []).filter(tab => this.menu.ids.includes(tab.id));
    const pick = tab => { close(); run("tab.select", { id: tab.id }); };
    return v_flex().id("tab-picker").track_focus(this.menu.focus).w_full().min_h(0).p(5).bg(t.popover).text_size(12.8)
      .on_window_mouse_move((e, cx) => { if (e.pressed_button !== "left" && this.pressed !== null) { this.pressed = this.over = null; cx.notify(); } })
      .on_mouse_up("left", (_e, cx) => { this.pressed = this.over = null; cx.notify(); })
      .when(tabs.length > 9, el => el.h(360).overflow_y_scrollbar().mode("hover").track_scroll(this.menu.scroll))
      .on_key_down((e, cx) => {
        if (e.key === "escape") close();
        else if ((e.key === "up" || e.key === "down") && tabs.length) {
          this.menu.at = (this.menu.at + (e.key === "down" ? 1 : tabs.length - 1)) % tabs.length;
          if (tabs.length > 9) this.menu.scroll.scroll_to_item(this.menu.at);
        }
        else if (e.key === "enter") { if (tabs[this.menu.at]) pick(tabs[this.menu.at]); }
        else return;
        cx.stop_propagation();
        cx.notify();
      })
      .children(tabs.map((tab, i) => {
        const lead = allPanes.find(p => p.tab === tab.id && p.program?.agent) ?? allPanes.find(p => p.tab === tab.id);
        const program = lead?.program;
        return h_flex().id(`picker-tab-${tab.id}`).relative().h(32).px(8).gap(9).rounded(7).items_center().flex_none()
          .text_color(t.foreground).when(i === this.menu.at, el => el.bg(t.selected)).hover(s => s.bg(t.hover)).cursor_pointer()
          .when(this.pressed === tab.id && this.over !== null && this.over !== tab.id, el => el.opacity(0.5))
          .when(this.pressed !== null && this.pressed !== tab.id && this.over === tab.id, el => {
            const from = tabs.findIndex(item => item.id === this.pressed);
            return el.child(div().absolute().left(0).right(0).h(2).bg(t.accent)
              .when(from < i, line => line.bottom(0)).when(from > i, line => line.top(0)));
          })
          .on_mouse_down("left", (e, cx) => { cx.stop_propagation(); this.pressed = tab.id; this.over = tab.id; if (e.click_count === 2) run("tab.rename", { id: tab.id }); })
          .on_mouse_move((_e, cx) => { if (this.pressed !== null && this.over !== tab.id) { this.over = tab.id; cx.notify(); } })
          .on_mouse_up("left", (_e, cx) => {
            const from = this.pressed; this.pressed = this.over = null;
            if (from && from !== tab.id && tabs.some(item => item.id === from)) run("tab.move", { id: from, index: i + 1 });
            else if (from === tab.id) pick(tab);
            cx.notify();
          })
          .on_mouse_down("right", (_e, cx) => {
            cx.stop_propagation();
            openOverlay({ mod: "shepherd-menu", kind: "popup", width: 220, height: 290, props: { tab: "tab", target: { id: tab.id, space: space.id } } });
          })
          .child(div().size(14).flex_none().when(Boolean(program?.icon), el => el.child(program.tint ? svg(program.icon).size(14).text_color(t.muted) : image(program.icon).size(14))))
          .child(div().flex_1().min_w(0).truncate().child(label(tab, lead)))
          .when(tab.status === "working", el => el.child(svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900)))
          .when(tab.status === "blocked" || tab.status === "done", el => el.child(div().size(6).rounded(3).flex_none().bg(t[tab.status])));
      }));
  }

  homes = new Map();

  cwdLabel(cwd, machine, cx) {
    if (!machine) return folder(cwd);
    if (!this.homes.has(machine)) {
      this.homes.set(machine, null);
      cx.spawn(async cx => {
        try {
          const windows = /^[A-Za-z]:[\\/]/.test(cwd);
          const result = await host.exec(windows ? "powershell" : "pwd",
            windows ? ["-NoProfile", "-Command", "$HOME"] : [], { on: machine, timeout: 3000 });
          if (result.code === 0 && result.stdout.trim()) {
            this.homes.set(machine, result.stdout.trimEnd());
            cx.notify();
            return;
          }
        } catch {}
        cx.timer.after(30000, cx => { this.homes.delete(machine); cx.notify(); });
      });
    }
    return folder(cwd, this.homes.get(machine));
  }

  render(cx) {
    const t = theme();
    if (this.menu) return this.renderMenu(t);
    const space = spaces().find(p => p.active);
    const shown = space?.tabs ?? [];
    const tab = shown.find(item => item.active);
    const allPanes = panes();
    const lone = tab && loneHeader(allPanes, tab.id);
    const lonePane = lone ? allPanes.find(p => p.tab === tab.id) : null;
    const root = layout(), sidebar = findNode(root, SIDEBAR.id), w = window();
    rememberWidth(root, sidebar);
    this.syncSidebar(sidebar);
    // With the sidebar gone the sheet would touch the window's edge: give it the same margin as on the right.
    const leftMargin = findNode(root, "sheet-left-margin");
    if (leftMargin && Boolean(leftMargin.hidden) === Boolean(sidebar?.hidden))
      run(sidebar?.hidden ? "layout.show" : "layout.hide", { id: "sheet-left-margin" });
    const panel = findNode(root, "panel"), body = findNode(root, "panel-body");
    const panels = panelItems(body, props()?.panels);
    this.syncChat(root);
    const chatTarget = this.chatTarget();
    const windows = w?.platform === "windows";
    const zoom = settings().zoom;
    const compact = (this.rowWidth ?? 900) / zoom < 830;
    const lights = w?.platform === "macos" && !w.fullscreen && root?.traffic_lights
      ? (root.traffic_lights[0] + 64) / zoom - (sidebar?.hidden ? 0 : sidebar?.size?.px ?? 0) : 0;
    const stop = (_e, cx) => cx.stop_propagation();
    const button = (id, icon, label, action, round = false, size = round ? 22 : 28) => div().id(id).size(size).flex_none().flex().items_center().justify_center()
      .rounded(round ? size / 2 : 6).when(round, el => el.bg(t.raised)).text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground))
      .cursor_pointer().accessibility_label(label).tooltip(label).on_mouse_down("left", stop).on_click(action).child(icon);
    this.syncPanel(space, panel, body, panels.map(p => p.id), cx);
    const toggle = (id, label, icon, on, action) =>
      h_flex().id(id).h(28).px(9).gap(6).flex_none().items_center().rounded(7)
        .cursor_pointer().accessibility_label(label).tooltip(label)
        .text_size(12.5).when(on, el => el.bg(t.selected)).text_color(on ? t.foreground : t.muted)
        .hover(s => s.bg(t.hover)).on_mouse_down("left", stop)
        .on_click(action).child(svg(icon).size(14)).when(!compact, el => el.child(label));
    const maestro = findNode(root, "maestro");
    const windowIcon = name => svg(`mods/tabs/win-${name}.svg`).size(windows ? 16 : 14);
    const activeLead = chatTarget?.pane ?? allPanes.find(p => p.tab === tab?.id && p.program?.agent) ?? allPanes.find(p => p.tab === tab?.id);
    const activeProgram = activeLead?.program;
    const showMode = chatTarget && (this.tabHovered || !activeProgram?.icon);
    const programIcon = showMode
      ? svg(chatTarget.chat ? "mods/workspace-chrome/terminal.svg" : "mods/shepherd-tabs/chat.svg").size(15)
      : activeProgram?.icon
        ? (activeProgram.tint ? svg(activeProgram.icon).text_color(t.muted) : image(activeProgram.icon)).size(14)
        : null;
    const openPicker = () => openOverlay({ mod: "shepherd-tabs", kind: "popup", width: 280,
      height: Math.min(380, Math.max(50, shown.length * 32 + 10)), props: { ids: shown.map(item => item.id) } });
    // The tab's name only says where you are: the chevron on the right chooses tabs.
    const picker = () => h_flex().id("active-tab-picker").text_size(12).h(30).max_w(compact ? 240 : 420).min_w(0).px(4).gap(8).items_center()
      .text_color(t.foreground)
      .on_hover((on, cx) => {
        this.tabHovered = on;
        cx.notify();
      })
      .on_mouse_down("right", (_e, cx) => {
        cx.stop_propagation();
        if (tab) openOverlay({ mod: "shepherd-menu", kind: "popup", width: 220, height: 290,
          props: { tab: "tab", target: { id: tab.id, space: space.id } } });
      })
      .when(Boolean(chatTarget), el => el.child(button("chat-toggle", programIcon,
        chatTarget.chat ? "Back to terminal (Ctrl + `)" : "Open chat (Ctrl + `)", () => this.toggleChat())
        .when(chatTarget.chat, icon => icon.bg(t.selected))))
      .when(!chatTarget && Boolean(programIcon), el => el.child(programIcon))
      .child(div().id("active-tab-name").min_w(0).truncate()
        .tooltip(`${space?.name ?? "Space"} · ${tab ? label(tab, activeLead) : "No tab"}`)
        .child(tab ? label(tab, activeLead) : "No tab"))
      .when(tab?.status === "working", el => el.child(svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900)))
      .when(tab?.status === "blocked" || tab?.status === "done", el => el.child(div().size(6).rounded(3).flex_none().bg(t[tab.status])));
    const chooser = () => div().id("active-tab-chooser").size(28).flex_none().flex().items_center().justify_center().rounded(6)
      .text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground))
      .cursor_pointer().accessibility_label(`Choose tab in ${space?.name ?? "this space"}`).tooltip("Choose tab")
      .on_mouse_down("left", stop).on_click(openPicker)
      .child(svg("mods/workspace-chrome/chevron-down.svg").size(14));
    const captionSize = windows ? 28 : 22;
    return h_flex().id("active-space-toolbar").relative().size_full().min_w(0).pl(Math.max(10, lights)).pr(10).gap(8).items_center()
      .on_size_change(({ width }, cx) => {
        if (width === this.rowWidth) return;
        this.rowWidth = width;
        cx.notify();
      })
      .when(Boolean(sidebar?.hidden), el => el.child(h_flex().h(30).flex_none().items_center()
        .child(Button.new("restore-sidebar").size(28).flex_none().flex().items_center().justify_center().rounded(6)
          .text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground)).focus(s => s.bg(t.selected))
          .cursor_pointer().accessibility_label("Show sidebar").tooltip("Show sidebar").on_mouse_down("left", stop)
          .on_click(toggleSidebar).child(svg("mods/workspace-chrome/sidebar.svg").size(15)))))
      .children((this.screens ?? []).map(s => button(s.id, svg(s.icon).size(15), s.title,
        () => openScreen(s.id, host, fs.exists))))
      .when(!compact, el => el.child(div().px(3).flex_none().text_size(12.5).font_semibold()
        .text_color(t.foreground).truncate().max_w(150).child(space?.name ?? "Space")))
      .when(!compact, el => el.child(svg("mods/workspace-chrome/chevron-right.svg").size(12).flex_none().text_color(t.dim)))
      .child(picker())
      .when(Boolean(lonePane?.branch), el => el.child(gitChip(t, lonePane, space)))
      .when(Boolean(lone?.pr), el => el.child(prPill(t, "tab-pr", lone.pr)))
      // The folder sits centred in the room the two ends leave.
      .child(h_flex().flex_1().min_w(0).justify_center().text_size(11.5).text_color(t.dim)
        .when(Boolean(lonePane?.cwd) && !compact, el => el.child(div().id("tab-cwd").min_w(0).truncate()
          .tooltip(lonePane.cwd).child(this.cwdLabel(lonePane.cwd, space?.machine, cx)))))
      .when(Boolean(lone && (lone.ctx !== null || lone.tight.length)), el => el.child(quota(t, lone)))
      .child(chooser())
      .child(toggle("swarm", "Maestro", "mods/shepherd-tabs/swarm.svg", this.maestroInstalled && maestro && !maestro.hidden,
        () => this.toggleMaestro()))
      .children(panels.map(p => {
        const on = panel && !panel.hidden && body?.active === p.id;
        return toggle("panel-" + p.id, p.title, p.icon, on, (_e, cx) => this.choosePanel(space, on ? null : p.id, cx));
      }))
      .when(w?.buttons, el => el.child(h_flex().ml(compact ? 0 : 8).gap(compact ? 3 : 6).flex_none()
        .child(button("minimize", windowIcon("min"), "Minimize", () => run("window.minimize"), !windows, compact ? 20 : captionSize))
        .child(button("maximize", windowIcon(w.maximized ? "restore" : "max"), w.maximized ? "Restore" : "Maximize", () => run("window.maximize"), !windows, compact ? 20 : captionSize))
        .child(button("close-window", windowIcon("close"), "Close window", () => run("window.close"), !windows, compact ? 20 : captionSize))));
  }
}
