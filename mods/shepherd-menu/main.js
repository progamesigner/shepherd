// Context menus, cloned from the shipped `menu` mod (0.1.12). Opened as a popup with
// props { tab: "pane" | "tab" | "space" | "global", target }; the layout's
// `terminal_menu` opens it for a terminal's right-click too.
// ↑/↓ move, Enter runs, Esc closes. An item is [label, command, args];
// a command "worktree" opens the worktree dialog instead.
//
// Shepherd additions: concise agent copy actions and inline terminal badges.
//   - target.withTab (the sidebar's pane rows) adds the pane's tab: Rename tab, Close tab.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { run, props, closeOverlay, openOverlay, theme, keys, terminals, spaces, panes, agents, exec, hc, notify } from "herdr";

// Where a space is now: its first terminal's live folder, else where it was made.
function place(s) {
  const tabs = new Set((s.tabs ?? []).map((c) => c.id));
  return panes().find((p) => tabs.has(p.tab) && p.cwd)?.cwd || s.folder;
}

// A space's checkout: "main" (a repo's own), "linked" (a worktree), or null.
async function checkout(folder, on) {
  const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd: folder, on });
  const common = await exec("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: folder, on });
  if (top.code !== 0 || common.code !== 0) return null;
  return common.stdout.trim() === `${top.stdout.trim()}/.git` ? "main" : "linked";
}

// One terminal, as an agent on any machine can find it again.
function terminalFacts(address) {
  const term = terminals().find((t) => t.address === address);
  const pane = panes().find((p) => p.terminal === address);
  const agent = agents().find((a) => a.address === address);
  const tab = spaces().flatMap(s => s.tabs ?? []).find(t => t.id === (pane?.tab ?? agent?.tab));
  return {
    address,
    taskName: term?.labels?.["shepherd.pane-name"] || tab?.name || pane?.name || agent?.program?.name || pane?.program?.name || term?.program?.name || "Terminal",
    folder: pane?.cwd ?? term?.foreground?.cwd ?? term?.cwd ?? null,
  };
}

function agentBlock(f) {
  return [f.taskName, f.address, f.folder].filter(Boolean).join(" — ");
}

// Copy rows for a terminal or every terminal in a tab.
function copyItems(addresses) {
  const facts = [...new Set(addresses)].map(terminalFacts);
  if (facts.length === 0) return [];
  const list = [];
  const folders = [...new Set(facts.map((x) => x.folder).filter(Boolean))];
  if (folders.length) list.push([folders.length === 1 ? "Copy folder" : "Copy folders", "copy", { text: folders.join("\n") }]);
  list.push([facts.length === 1 ? "Copy address" : "Copy addresses", "copy", { text: facts.map((x) => x.address).join("\n") }]);
  list.push(["Copy for agent", "copy", { text: facts.map(agentBlock).join("\n") }]);
  return list;
}

function badgeItem(address) {
  const current = terminals().find((t) => t.address === address)?.labels?.["shepherd.badge"] ?? "";
  return [[current ? "Edit badge…" : "Set badge…", "badge", { address, current }]];
}

function items(p, git) {
  p = p ?? {};
  const tg = p.target ?? {};
  switch (p.tab) {
    case "pane": {
      // A kept sub-agent can go back under its parent, still running.
      const all = terminals();
      const term = all.find((t) => t.address === tg.terminal);
      const parent = term?.parent && all.find((t) => t.address === term.parent);
      // Once they go to the program, Shift+right-click still opens this menu.
      const toProgram = term?.labels?.["herdr.right-click"] === "program";
      // A terminal shown outside a tab (a layout terminal block, a window) has
      // no pane to split, zoom or close: its pane is the block's id.
      const pane = panes().find((x) => x.pane === tg.pane);
      const inTab = Boolean(pane);
      const tabId = tg.tab ?? pane?.tab;
      return [
        ...(inTab
          ? [
              ["Rename", "pane.rename", { pane: tg.pane }],
              ["Split right", "pane.split", { direction: "right", pane: tg.pane }],
              ["Split down", "pane.split", { direction: "down", pane: tg.pane }],
              [pane.zoomed ? "Unzoom" : "Zoom", "pane.zoom", { pane: tg.pane }],
            ]
          : []),
        ...(term
          ? [
              toProgram
                ? ["Use Herdr right-click menu", "terminal.right_click", { terminal: term.address, to: "menu" }]
                : ["Send right-clicks to pane", "terminal.right_click", { terminal: term.address, to: "program" }],
            ]
          : []),
        ...(parent ? [[`Send back to ${parent.name || parent.address}`, "terminal.park", { terminal: term.address }]] : []),
        ...(tg.withTab && tabId ? [["Rename tab", "tab.rename", { id: tabId }]] : []),
        ...(term ? badgeItem(term.address) : []),
        ...copyItems(term ? [term.address] : []),
        ...(inTab ? [["Close pane", "pane.close", { pane: tg.pane }]] : []),
        ...(tg.withTab && tabId ? [["Close tab", "tab.close", { id: tabId }]] : []),
      ];
    }
    case "tab": {
      const addresses = [...new Set(panes().filter((x) => x.tab === tg.id && x.terminal).map((x) => x.terminal))];
      return [
        ["Rename", "tab.rename", { id: tg.id }],
        ["New tab", "tab.new", { space: tg.space }],
        ...(addresses.length === 1 ? badgeItem(addresses[0]) : []),
        ...copyItems(addresses),
        ["Close", "tab.close", { id: tg.id }],
      ];
    }
    case "space":
      return [
        ["Rename", "space.rename", { id: tg.id }],
        ...(git ? [["New worktree", "worktree", { space: tg.id, action: "new" }], ["Open worktree", "worktree", { space: tg.id, action: "open" }]] : []),
        ...(git === "linked" ? [["Remove worktree", "worktree", { space: tg.id, action: "remove" }]] : []),
        ["Close", "space.close", { id: tg.id }],
      ];
    default:
      return [
        ["New space", "space.new", {}],
        ["Keybinds", "app.help", {}],
        ["Theme: graphite", "app.theme", { name: "graphite" }],
        ["Theme: ink", "app.theme", { name: "ink" }],
        ["Theme: moss", "app.theme", { name: "moss" }],
        ["Theme: atom one dark", "app.theme", { name: "atom-one-dark" }],
      ];
  }
}

function menuIcon(command, args) {
  if (command === "copy") return "mods/shepherd-menu/copy.svg";
  const name = command.endsWith(".close") ? "x" : command === "badge" || command.endsWith(".rename") ? "square-pen" : command.endsWith(".new") ? "plus" : command === "worktree" ? "git-branch" : command === "app.help" ? "terminal" : command === "app.theme" ? "settings" : command === "pane.split" ? (args?.direction === "down" ? "panel-bottom" : "panel-right") : command === "pane.zoom" ? "square" : "terminal";
  return `mods/workspace-chrome/${name}.svg`;
}

// The key bound to a command, for the hint on the right.
function shortcut(name, args) {
  if (name === "copy") return "";
  // `pane.split:right` binds pane.split with { direction: "right" }.
  const value = args && Object.values(args)[0];
  const k = keys().find((b) => b.section === "global" && (b.action === name || b.action === `${name}:${value}`));
  return k ? k.keys : "";
}

// A line goes above the first copy item and above the first close item.
function separated(list, i) {
  if (i === 0) return false;
  const [, command] = list[i], [, before] = list[i - 1];
  if (command === "copy") return before !== "copy";
  if (command.endsWith(".close")) return !before.endsWith(".close");
  return command === "app.help" || (command === "app.theme" && before !== "app.theme");
}

export default class Menu extends View {
  init(_props, cx) {
    this.at = 0;
    this.git = null;
    this.badge = null;
    this.handle = cx.focus_handle();
    this.handle.focus();
    const p = props();
    const space = p?.tab === "space" && spaces().find((s) => s.id === p.target?.id);
    const folder = space && place(space);
    if (folder)
      cx.spawn(async (cx) => {
        this.git = await checkout(folder, space.machine).catch(() => null);
        cx.notify();
      });
  }

  choose(i, cx) {
    const it = items(props(), this.git)[i];
    if (!it) return;
    if (it[1] === "badge") {
      this.badge = { ...it[2], error: null };
      this.badgeInput = InputState.new({ placeholder: "Up to 24 characters" });
      let current = it[2].current;
      try {
        const data = JSON.parse(current);
        if (typeof data?.text === "string") {
          this.badge.data = data;
          current = data.text;
        }
      } catch {}
      this.badgeInput.set_value(current);
      this.badgeInput.on("change", (_e, cx) => {
        const value = [...this.badgeInput.value().replace(/[\u0000-\u001f\u007f]/g, " ")];
        if (value.length > 24) this.badgeInput.set_value(value.slice(0, 24).join(""));
        else if (value.join("") !== this.badgeInput.value()) this.badgeInput.set_value(value.join(""));
        if (this.badge) this.badge.error = null;
        cx.notify();
      });
      this.badgeInput.on("submit", (_e, cx) => this.saveBadge(cx));
      this.badgeInput.focus();
      cx.notify();
      return;
    }
    closeOverlay(props()?.overlay);
    if (it[1] === "copy") {
      cx.write_to_clipboard(it[2].text);
      const first = it[2].text.split("\n")[0];
      notify({ title: "Copied", body: it[2].text.includes("\n") ? `${first} …` : first, level: "success" });
    } else if (it[1] === "worktree") openOverlay({ mod: "worktree", kind: "dialog", ...(it[2].action === "open" ? { width: 560, height: 480 } : { width: 440, height: 260 }), props: it[2] });
    else run(it[1], it[2]);
  }

  saveBadge(cx, clear = false) {
    const editor = this.badge;
    if (!editor || editor.saving) return;
    const value = clear ? "" : [...this.badgeInput.value().replace(/[\u0000-\u001f\u007f]/g, " ")].slice(0, 24).join("").trim();
    editor.saving = true;
    cx.notify();
    const label = value && editor.data ? JSON.stringify({ ...editor.data, text: value }) : value;
    cx.spawn(async cx => {
      try {
        const r = await hc(["label", editor.address, "shepherd.badge=" + label]);
        if (r.code !== 0) throw Error((r.stderr || r.stdout || "hc label failed").trim());
        closeOverlay(props()?.overlay);
      } catch (error) {
        editor.saving = false;
        editor.error = String(error.message ?? error).slice(0, 120);
        cx.notify();
      }
    });
  }

  render(cx) {
    const t = theme();
    const list = items(props(), this.git);
    return v_flex()
      .id("menu")
      .track_focus(this.handle)
      .w_full()
      .min_h(0)
      .p(5)
      .bg(t.popover)
      .text_size(12.8)
      .on_key_down((e, cx) => {
        if (this.badge) {
          if (this.badge.saving) return;
          if (e.key === "escape") { this.badge = null; this.handle.focus(); cx.notify(); }
          else if (e.key === "enter") this.saveBadge(cx);
          else return;
          return;
        }
        if (e.key === "down") this.at = (this.at + 1) % list.length;
        else if (e.key === "up") this.at = (this.at + list.length - 1) % list.length;
        else if (e.key === "enter") this.choose(this.at, cx);
        else if (e.key === "escape") closeOverlay(props().overlay);
        else return;
        cx.notify();
      })
      .children(this.badge ? this.renderBadge(t, cx) :
        list.map((it, i) =>
          v_flex()
            .when(separated(list, i), (el) => el.child(div().mx(7).my(4).h(1).bg(t.border)))
            .child(h_flex()
            .id(`mi-${i}`)
            .h(29)
            .px(8)
            .gap(9)
            .rounded(7)
            .items_center()
            .justify_between()
            .text_color(t.foreground)
            .when(i === this.at, (el) => el.bg(t.selected))
            .hover((s) => s.bg(t.hover))
            .on_click((_e, cx) => this.choose(i, cx))
            .child(svg(menuIcon(it[1], it[2])).size(14).flex_none().text_color(t.muted))
            .child(div().flex_1().child(it[0]))
            .child(div().text_size(11).text_color(t.dim).child(shortcut(it[1], it[2])))),
        ),
      );
  }

  renderBadge(t, cx) {
    const row = (label, action) => h_flex().h(30).px(8).gap(8).items_center().rounded(7).hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => action(cx)).child(div().text_color(t.foreground).child(label));
    return [
      div().px(8).py(5).text_color(t.foreground).child(this.badge.current ? "Edit badge" : "Set badge"),
      div().w_full().child(Input.new(this.badgeInput).w_full().px(8).py(5).rounded(7).border_1().border_color(t.input).bg(t.background).text_size(12.8).text_color(t.foreground)),
      row("Save", (cx) => this.saveBadge(cx)),
      ...(this.badge.current ? [row("Clear badge", (cx) => this.saveBadge(cx, true))] : []),
      row("Cancel", (cx) => { if (this.badge.saving) return; this.badge = null; this.handle.focus(); cx.notify(); }),
      ...(this.badge.error ? [div().px(8).text_size(11).text_color(t.blocked).child(this.badge.error)] : []),
    ];
  }
}
