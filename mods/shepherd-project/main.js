// Project: the focused pane's folder, what changed in it, and its history, in one panel. Its views
// are Files (files.js), Changes (changes/, from reviewer) and History (history/, from git-graph);
// above them sit the repo and branch. This mod also draws their overlays: the send dialog
// (props.dialog) and History's menu, action dialogs and update window (props.role).
// Commands: "shepherd-project.files", ".changes" and ".history" show a view, ".focus" focuses it;
// ".ask", ".submit", ".clear" and ".scope" go to Changes. Another mod (or an overlay) shows a view
// by setting shared "shepherd.project.show" to { view, at: Date.now() }.
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { props, shared, theme, nextCommand, checking } from "herdr";
import Files from "./files.js";
import Changes from "./changes/changes.js";
import { Graph } from "./history/graph.js";
import { Menu } from "./history/menu.js";
import { Dialog } from "./history/dialog.js";
import { Update } from "./history/update.js";

const VIEWS = [
  { id: "files", label: "Files", icon: "mods/files/file.svg" },
  { id: "changes", label: "Changes", icon: "mods/shepherd-project/changes/changes.svg" },
  { id: "history", label: "History", icon: "mods/shepherd-project/history/icons/graph.svg" },
];
const SHOW = "shepherd.project.show";
const known = (id) => VIEWS.some((v) => v.id === id);

// Files and Changes are views of their own; built here, they share this panel's window.
function make(Class, initProps, cx) {
  const part = Object.create(Class.prototype);
  part.init(initProps, cx);
  return part;
}

export default class Project extends View {
  init(initProps, cx) {
    const role = props()?.role;
    if (props()?.dialog) { this.overlay = make(Changes, initProps, cx); return; }
    if (role) { this.overlay = new (role === "menu" ? Menu : role === "dialog" ? Dialog : Update)(); this.overlay.init(cx); return; }
    const saved = localStorage.getItem("view");
    this.view = known(saved) ? saved : "files";
    this.seenShow = shared(SHOW)?.at;
    // Files gives the repo and branch above; Changes gives its tab's count, so both start at once.
    this.parts = { files: make(Files, initProps, cx), changes: make(Changes, initProps, cx) };
    this.part(this.view, cx);
    // Switching tabs or panes does not redraw the panel: the views catch up with the focus here.
    cx.timer.every(500, (cx) => {
      const { changes, history } = this.parts;
      if (changes.stale()) { changes.refresh(cx); cx.notify(); }
      if (history && this.view === "history" && history.key() !== history.context) { history.refresh(cx); cx.notify(); }
    });
    if (checking()) return;
    cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand();
        if (known(c)) this.show(c, cx);
        else if (c === "focus") this.part(this.view, cx).handle?.focus();
        else this.parts.changes.command(c, cx);
        cx.notify();
      }
    });
  }

  // History reads every open folder's log ahead, so it starts only when first shown.
  part(id, cx) {
    if (id === "history" && !this.parts.history) { this.parts.history = new Graph(); this.parts.history.init(cx); }
    return this.parts[id];
  }

  show(id, cx) {
    this.view = id;
    localStorage.setItem("view", id);
    this.part(id, cx);
    cx.notify();
  }

  // The repo (and the subfolder the pane is in), its branch, and how far it is from upstream.
  identity(t) {
    const files = this.parts.files, repo = files.repo, s = repo?.status;
    const folder = files.root?.split(/[\\/]/).filter(Boolean).pop() ?? null;
    const name = repo ? [repo.name, files.prefix].filter(Boolean).join("/") : folder ?? "No folder";
    return h_flex().h(34).flex_none().px(12).gap(6).items_center().text_size(12.5)
      .child(div().flex_none().max_w("45%").truncate().font_semibold().child(name))
      .when(Boolean(repo), (el) => el
        .child(svg("mods/shepherd-project/history/icons/branch.svg").size(12).flex_none().text_color(t.dim))
        .child(div().min_w(0).truncate().child(s.branch ?? "detached"))
        .when(s.ahead > 0, (el) => el.child(div().flex_none().text_color(t.ansi2).child(`↑${s.ahead}`)))
        .when(s.behind > 0, (el) => el.child(div().flex_none().text_color(t.ansi1).child(`↓${s.behind}`)))
        .when(repo.worktree, (el) => el.child(div().id("project-worktree").flex_none().px(5).rounded(4).text_size(10.5)
          .bg(t.accent + "26").text_color(t.accent).tooltip(`Worktree at ${files.root}`).child("worktree"))))
      .when(!repo && Boolean(files.root) && !files.loading, (el) => el.child(div().flex_none().text_color(t.dim).child("not a git repo")))
      .child(div().flex_1());
  }

  switcher(t) {
    // A count from the folder before is worse than none: it shows only once Changes has read this one.
    const changes = this.parts.changes, count = changes.stale() || changes.loading ? 0 : changes.files?.length ?? 0;
    const tab = (v) => {
      const on = this.view === v.id;
      return h_flex().id(`project-${v.id}`).flex_1().min_w(0).h(26).px(8).gap(6).items_center().justify_center().rounded(6)
        .text_size(12.5).cursor_pointer()
        .when(on, (el) => el.bg(t.selected ?? t.hover).text_color(t.foreground).font_medium())
        .when(!on, (el) => el.text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground)))
        .on_click((_e, cx) => this.show(v.id, cx))
        .child(svg(v.icon).size(13).flex_none())
        .child(div().min_w(0).truncate().child(v.label))
        .when(v.id === "changes" && count > 0, (el) => el.child(div().flex_none().text_size(11).text_color(t.dim).child(String(count))));
    };
    return h_flex().flex_none().px(8).pb(6)
      .child(h_flex().w_full().p(2).gap(2).rounded(8).bg(t.surface).border_1().border_color(t.border).children(VIEWS.map(tab)));
  }

  render(cx) {
    if (this.overlay) return this.overlay.render(cx);
    const show = shared(SHOW);
    if (show?.at && show.at !== this.seenShow && known(show.view)) { this.seenShow = show.at; this.view = show.view; }
    const t = theme(), part = this.part(this.view, cx);
    return v_flex().id("project").size_full().min_h(0).overflow_hidden().bg(t.background).text_color(t.foreground)
      .when(!props()?.bare, (el) => el.rounded(10).border_1().border_color(t.border))
      .child(this.identity(t))
      .child(this.switcher(t))
      .child(v_flex().flex_1().min_h(0).border_t(1).border_color(t.border).child(part.render(cx)));
  }
}
