// Files with git built in: the focused pane's folder as a tree (cloned from Herdr's shipped
// `files` mod, 0.1.20), each row colored by its git status with lines added and removed,
// folders adding up what changed under them and ignored paths dimmed. All | Changed switches
// to just what `git status` lists. Search reads git's files (or the disk). Space or a
// double-click previews a file floating, Enter opens it in a tab (shepherd-preview);
// right-click for paths, the system's apps, or to hand `@path` to the tab's agent.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, Popup } from "gpui-base";
import { spaces, panes, focused, exec, watchFolder, theme, settings, window, props, run, openOverlay, shared, nextCommand, checking } from "herdr";
import { parseStatus, parseNumstat, markOf, ignoredOf, folderStats, virtualTree, changedItems, search } from "./git.js";

function location() {
  const space = spaces().find(s => s.active), f = focused();
  const pane = f?.pane ? panes().find(p => p.pane === f.pane) : null;
  const on = f?.pane === null ? (f.terminal?.includes("/") ? f.terminal.split("/")[0] : null) : space?.machine ?? null;
  return { cwd: pane?.cwd || f?.cwd || space?.folder, on, space: space?.id, folder: space?.folder };
}
const key = () => JSON.stringify(location());
const slash = (p) => (p ?? "").replace(/\\/g, "/").replace(/\/+$/, "");
const under = (root, path) => path ? `${root.endsWith("/") || root.endsWith("\\") ? root : root + "/"}${path}` : root;
const join = (a, b) => a && b ? `${a}/${b}` : a || b;
const PER_FOLDER = 500, TOTAL = 5000, FOUND = 500;
const PREVIEW = "shepherd-preview", PREVIEW_OPEN = "shepherd.preview";

// One folder from disk: [{ name, dir, link?: target, broken? }].
async function directory(path, on) {
  const windowsDirectory = async () => {
    // Windows PowerShell otherwise uses the console code page; exec decodes UTF-8.
    const r = await exec("powershell", ["-NoProfile", "-Command", "[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); & { param($p) @(Get-ChildItem -LiteralPath $p -Force -ErrorAction Stop | Where-Object Name -ne '.git' | Select-Object -First 501 | ForEach-Object { @{ name=$_.Name; dir=($_.PSIsContainer -and (-not ($_.Attributes -band [IO.FileAttributes]::ReparsePoint) -or -not $_.LinkType -or ($_.Target -and [IO.Directory]::Exists(([IO.Path]::Combine([IO.Path]::GetDirectoryName($_.FullName), $_.Target[0])))))) } }) | ConvertTo-Json -Compress } '" + path.replace(/['‘’‚‛]/g, "$&$&") + "'"], { on });
    if (r.code !== 0) throw new Error(r.stderr || "Cannot list this folder");
    const result = JSON.parse(r.stdout || "[]");
    return Array.isArray(result) ? result : [result];
  };
  if (!on && window()?.platform === "windows" && !settings()?.wsl) return windowsDirectory();
  // kind: d folder, f file, L link to a folder, l link to a file, x link to nothing; then name, link target.
  const script = 'n=0; for p in "$1"/* "$1"/.[!.]* "$1"/..?*; do [ -e "$p" ] || [ -L "$p" ] || continue; name=${p##*/}; [ "$name" = .git ] && continue; to=; if [ -L "$p" ]; then to=$(readlink "$p"); if [ ! -e "$p" ]; then kind=x; elif [ -d "$p" ]; then kind=L; else kind=l; fi; elif [ -d "$p" ]; then kind=d; else kind=f; fi; printf "%s\\0%s\\0%s\\0" "$kind" "$name" "$to"; n=$((n+1)); [ "$n" -gt 500 ] && break; done; test -d "$1"';
  let r;
  try { r = await exec("sh", ["-c", script, "files", path], { on, timeout: 20000 }); }
  catch (e) {
    if (on && String(e).includes("cannot start sh: program not found")) return windowsDirectory();
    throw e;
  }
  if (r.code !== 0) throw new Error(r.stderr?.trim() || `Cannot list ${path}`);
  const fields = r.stdout.split("\0"), out = [];
  for (let i = 0; i + 2 < fields.length; i += 3) {
    const kind = fields[i];
    out.push({ name: fields[i + 1], dir: kind === "d" || kind === "L", ...(fields[i + 2] ? { link: fields[i + 2], broken: kind === "x" } : {}) });
  }
  return out;
}

// The repo's status and lines changed; slow repos are asked less often (as the shipped panels do).
async function scan(cwd, on) {
  const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd, on }).catch(() => null);
  if (top?.code !== 0) return { top: null };
  const root = top.stdout.trim(), started = Date.now();
  const git = (args) => exec("git", ["--no-optional-locks", "-c", "core.fsmonitor=false", ...args], { cwd: root, on, timeout: 20000 });
  const st = await git(["status", "--porcelain=v1", "-z", "--branch", "--no-renames", "--untracked-files=normal", "--ignored=matching"]);
  if (st.code !== 0) throw new Error(st.stderr || "git status failed");
  const status = parseStatus(st.stdout);
  const num = status.files.size ? await git(["diff", "--numstat", "-z", "--no-renames", "HEAD"]).catch(() => null) : null;
  return { top: root, status, lines: num?.code === 0 ? parseNumstat(num.stdout) : new Map(), took: Date.now() - started };
}

export default class Files extends View {
  init(_props, cx) {
    this.saved = new Map();
    this.entries = new Map(); this.folders = new Set(); this.closed = new Set(); this.pending = new Set();
    this.view = localStorage.getItem("view") === "changed" ? "changed" : "all";
    this.disk = false; // search the disk instead of git's files
    this.query = "";
    this.handle = cx.focus_handle();
    this.input = InputState.new({ placeholder: "Search files" });
    this.input.on("change", (_e, cx) => { this.query = this.input.value(); this.sel = null; this.find(cx); cx.notify(); });
    this.input.on("focus", (_e, cx) => { this.searchFocused = true; cx.notify(); });
    this.input.on("blur", (_e, cx) => { this.searchFocused = false; cx.notify(); });
    this.refresh(cx);
    cx.timer.every(500, cx => this.refreshIfDue(cx));
    if (checking()) return;
    cx.spawn(async (cx) => { for (;;) { if (await nextCommand() === "focus") this.handle.focus(); cx.notify(); } });
  }

  refreshIfDue(cx) {
    const active = window()?.active !== false, context = this.context;
    const refocused = active && this.windowActive === false;
    this.windowActive = active;
    // Switching tabs or panes does not redraw this panel; a new folder is read at once.
    if (!context || key() !== context.key) { this.refresh(cx); cx.notify(); return; }
    if (refocused && (context.dirtyAt || !context.watch)) context.catchUp = true;
    if (!active || this.loading) return;
    const now = Date.now();
    if (context.catchUp || (context.dirtyAt && now >= context.watchAt) || now >= context.pollAt) this.refresh(cx);
  }

  watch(root, context, cx) {
    if (context.on || context.watch?.root === root) return;
    context.watch?.pending?.cancel();
    const watch = { root };
    context.watch = watch;
    cx.spawn(async cx => {
      try {
        while (this.context === context && context.watch === watch) {
          watch.pending = watchFolder(root);
          const paths = await watch.pending;
          if (paths.length && context.watch === watch && this.current(context)) {
            context.dirtyAt = Date.now() + 1;
            this.refreshIfDue(cx);
          }
        }
      } catch {
        if (context.watch === watch) context.watch = null;
      }
    });
  }

  current(context) { return this.context === context && key() === context.key; }

  // Where a row's path starts: the pane's folder in All, the repo's top in Changed and search.
  base(view = this.shown()) { return view === "all" ? this.root : this.repo?.top ?? this.root; }
  shown() { return this.query.trim() ? "search" : this.view === "changed" && this.repo?.top ? "changed" : "all"; }
  // A row's path from the repo's top, for its git status.
  fromTop(path, view = this.shown()) { return view === "all" ? join(this.prefix, path) : path; }

  async loadFolder(path, context, view = "all") {
    const { on } = context;
    const entries = await directory(under(this.base(view), path), on);
    if (!this.current(context)) return;
    const used = [...this.entries.entries()].filter(([p]) => p !== path).reduce((n, [, e]) => n + e.length, 0);
    this.entries.set(`${view === "all" ? "" : "@"}${path}`, entries.slice(0, Math.max(0, Math.min(PER_FOLDER, TOTAL - used))).sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name)));
    if (entries.length > PER_FOLDER || used + entries.length > TOTAL) this.limited = true;
  }

  refresh(cx) {
    const { cwd, on, folder } = location(), next = key();
    const visiting = next !== this.context?.key;
    if (visiting) {
      if (this.context) {
        this.saved.set(this.context.key, { folders: this.folders, closed: this.closed, sel: this.sel });
        this.context.watch?.pending?.cancel();
      }
      const saved = this.saved.get(next);
      this.context = { key: next, cwd, on, dirtyAt: 0 }; this.root = cwd; this.on = on; this.entries = new Map();
      this.folders = new Set(saved?.folders); this.closed = new Set(saved?.closed); this.sel = saved?.sel ?? null;
      this.pending = new Set(); this.repo = null; this.prefix = ""; this.error = null; this.limited = false; this.loading = false; this.gone = null;
      this.known = null; this.found = null; this.menu = null;
    }
    const context = this.context;
    const now = Date.now();
    if (!cwd) { context.catchUp = false; context.dirtyAt = 0; context.pollAt = now + 10000; return; }
    if (this.loading) return;
    context.catchUp = false;
    context.pollAt = context.watchAt = now + 10000;
    this.loading = true;
    this.limited = false;
    cx.spawn(async cx => {
      try {
        const dirtyAtListing = context.dirtyAt;
        // Git runs while the folder is listed; the tree shows first and its colors follow.
        const scanOf = (dir) => scan(dir, on).catch((error) => ({ top: null, error }));
        let root = this.root, scanning = scanOf(root);
        try { await this.loadFolder("", context); }
        catch (e) {
          // A pane whose folder is gone (a removed worktree) shows its space's folder instead.
          if (!this.current(context) || !folder || slash(folder) === slash(root)) throw e;
          this.gone = root; this.root = root = folder; scanning = scanOf(root);
          await this.loadFolder("", context);
        }
        if (!this.current(context)) return;
        this.watch(root, context, cx);
        cx.notify();
        for (const path of this.folders) {
          if (!this.current(context)) return;
          if (!path.startsWith("@")) await this.loadFolder(path, context).catch(() => this.folders.delete(path));
        }
        const repo = await scanning;
        if (!this.current(context)) return;
        if (repo.error) throw repo.error;
        if (repo.top) {
          repo.stats = folderStats(repo.status, repo.lines);
          const delay = repo.took < 500 ? 0 : Math.min(60000, 5 * repo.took);
          context.watchAt = Date.now() + delay;
          context.pollAt = Date.now() + Math.max(10000, delay);
          const c = slash(root), t = slash(repo.top);
          this.prefix = c.toLowerCase().startsWith(t.toLowerCase() + "/") ? c.slice(t.length + 1) : "";
          this.repo = repo;
          // Untracked folders opened in Changed come from disk too.
          for (const path of this.folders) if (path.startsWith("@")) await this.loadFolder(path.slice(1), context, "changed").catch(() => {});
        }
        if (context.dirtyAt <= dirtyAtListing) context.dirtyAt = 0;
        this.repo = repo.top ? repo : null; this.error = null;
        if (this.query.trim()) { this.known = null; this.find(cx); }
      } catch (e) { if (this.current(context)) this.error = String(e?.message ?? e); }
      finally {
        if (this.context === context) this.loading = false;
        cx.notify();
      }
    });
  }

  // Every path search looks through: git's files (tracked and untracked, not ignored), or the disk.
  find(cx) {
    if (!this.query.trim()) { this.found = null; return; }
    const context = this.context, disk = this.disk || !this.repo, base = this.base("search");
    const want = `${disk}|${base}`;
    if (this.known?.want === want) { this.found = search(this.known.paths, this.query, FOUND); return; }
    if (this.knowing === want) return;
    this.knowing = want;
    cx.spawn(async cx => {
      try {
        let r;
        if (!disk) r = await exec("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: base, on: this.on, timeout: 20000 });
        else if (!this.on && window()?.platform === "windows" && !settings()?.wsl)
          r = await exec("powershell", ["-NoProfile", "-Command", "[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); Get-ChildItem -LiteralPath '" + base.replace(/'/g, "''") + "' -Recurse -File -Force -Name -ErrorAction SilentlyContinue | Where-Object { $_ -notmatch '(^|\\\\)\\.git(\\\\|$)' } | Select-Object -First 50000 | ForEach-Object { $_.Replace('\\', '/') + [char]0 }"], { on: this.on, timeout: 30000 });
        else r = await exec("sh", ["-c", 'cd "$1" && find . -name .git -prune -o \\( -type f -o -type l \\) -print | head -n 50000 | sed "s|^\\./||" | tr "\\n" "\\0"', "files", base], { on: this.on, timeout: 30000 });
        if (!this.current(context)) return;
        this.known = { want, paths: (r.stdout ?? "").split("\0").filter(Boolean) };
        this.found = search(this.known.paths, this.query, FOUND);
      } catch (e) { this.error = String(e?.message ?? e); }
      finally { if (this.knowing === want) this.knowing = null; cx.notify(); }
    });
  }

  setView(view, cx) {
    this.view = view; this.sel = null;
    localStorage.setItem("view", view);
    cx.notify();
  }

  // Folders in All open from disk; in Changed and search every folder starts open (`closed` holds
  // those shut), except an untracked folder, which opens from disk like All's.
  isOpen(row) {
    if (row.view === "all" || row.disk) return this.folders.has(row.disk ? `@${row.path}` : row.path);
    return !this.closed.has(`${row.view}:${row.path}`);
  }

  toggle(row, cx) {
    if (row.view !== "all" && !row.disk) {
      const k = `${row.view}:${row.path}`;
      this.closed.has(k) ? this.closed.delete(k) : this.closed.add(k);
      return cx.notify();
    }
    const k = row.disk ? `@${row.path}` : row.path;
    if (this.folders.has(k)) {
      for (const folder of [...this.folders]) if (folder === k || folder.startsWith(k + "/")) {
        this.folders.delete(folder);
        this.entries.delete(folder);
      }
    } else {
      this.folders.add(k);
      if (!this.entries.has(k) && !this.pending.has(k)) {
        const context = this.context;
        this.pending.add(k);
        cx.spawn(async cx => {
          try { await this.loadFolder(row.path, context, row.disk ? "changed" : "all"); }
          catch (e) { if (this.current(context)) this.error = String(e?.message ?? e); }
          finally { if (this.context === context) this.pending.delete(k); cx.notify(); }
        });
      }
    }
    cx.notify();
  }

  // The rows on screen, depth first: [{ path, name, dir, depth, view, disk, link, broken, open }].
  flatten() {
    const view = this.shown(), out = [];
    let tree = null, truncated = false;
    if (view === "changed") ({ items: tree, truncated } = changedItems(this.repo?.status));
    if (view === "search") ({ items: tree, truncated } = this.found ?? { items: [] });
    const virtual = tree ? virtualTree(tree) : null;
    const untracked = this.repo?.status.untracked ?? new Set();
    const walk = (prefix, depth, disk) => {
      const list = disk || !virtual ? this.entries.get(`${disk ? "@" : ""}${prefix}`) ?? [] : virtual.get(prefix) ?? [];
      for (const e of list) {
        if (out.length >= TOTAL || depth > 40) return;
        const path = join(prefix, e.name);
        const fromDisk = disk || (virtual && e.dir && untracked.has(path) && view === "changed");
        const row = { path, name: e.name, dir: e.dir, depth, view, disk: fromDisk, link: e.link, broken: e.broken };
        row.open = e.dir && this.isOpen(row);
        out.push(row);
        if (row.open) walk(path, depth + 1, fromDisk);
      }
    };
    walk("", 0, false);
    return { rows: out, truncated };
  }

  // A file's absolute path, and the preview of it: floating (follows the selection) or in a tab.
  abs(row) { return under(this.base(row.view), row.path); }
  preview(row, tab) {
    if (!row || row.dir) return;
    const path = this.abs(row);
    if (tab) run("tab.new", { mod: PREVIEW, name: row.name, props: { path, on: this.on ?? null, tab: true } });
    else openOverlay({ mod: PREVIEW, kind: "window", key: PREVIEW, width: 900, height: 620, props: { path, on: this.on ?? null } });
  }

  select(row, cx) {
    this.sel = row ? `${row.view}:${row.path}` : null;
    const open = shared(PREVIEW_OPEN);
    if (row && !row.dir && open && open.path !== this.abs(row)) this.preview(row, false);
    cx.notify();
  }

  // The agent in the shown tab to hand a path to: the focused pane's, else its first.
  agent() {
    const tab = spaces().find(s => s.active)?.tabs?.find(t => t.active)?.id;
    const list = panes().filter(p => p.tab === tab && p.terminal && p.program?.agent);
    return list.find(p => p.focused) ?? list[0] ?? null;
  }

  send(row, cx) {
    const a = this.agent();
    if (!a) return;
    const path = this.abs(row), cwd = slash(a.cwd);
    const rel = cwd && slash(path).startsWith(cwd + "/") ? slash(path).slice(cwd.length + 1) : path;
    cx.write_to_clipboard(`@${rel} `);
    run("pane.focus", { pane: a.pane });
    run("terminal.paste");
  }

  systemOpen(path, reveal) {
    const platform = window()?.platform;
    const [cmd, args] = platform === "macos" ? ["open", reveal ? ["-R", path] : [path]]
      : platform === "windows" ? ["explorer.exe", reveal ? [`/select,${path.replace(/\//g, "\\")}`] : [path.replace(/\//g, "\\")]]
      : ["xdg-open", [reveal ? path.replace(/\/[^/]*$/, "") : path]];
    exec(cmd, args).catch(() => {});
  }

  menuView(t, row) {
    const a = this.agent();
    const item = (id, label, action) => div().id(`fm-${id}`).px(10).py(6).rounded(6).text_size(12).cursor_pointer()
      .hover(s => s.bg(t.hover)).on_click((_e, cx) => { cx.stop_propagation(); this.menu = null; action(cx); cx.notify(); }).child(label);
    const items = [];
    if (!row.dir) items.push(item("pv", "Preview", () => this.preview(row, false)), item("tab", "Open in a tab", () => this.preview(row, true)));
    else items.push(item("fold", row.open ? "Close" : "Open", (cx) => this.toggle(row, cx)));
    if (!this.on) items.push(item("app", "Open with default app", () => this.systemOpen(this.abs(row), false)),
      item("reveal", "Reveal in folder", () => this.systemOpen(this.abs(row), true)));
    items.push(item("rel", "Copy relative path", (cx) => cx.write_to_clipboard(this.fromTop(row.path, row.view))),
      item("abs", "Copy absolute path", (cx) => cx.write_to_clipboard(this.abs(row))));
    if (a) items.push(item("send", `Send @path to ${a.name || a.program?.name || "the agent"}`, (cx) => this.send(row, cx)));
    return v_flex().id("files-menu").on_mouse_down_out((_e, cx) => { this.menu = null; cx.notify(); }).w(230).p(4).rounded(8).bg(t.popover).border_1().border_color(t.border).shadow_md().text_color(t.foreground).children(items);
  }

  keys(e, cx) {
    const { rows } = this.flatten(), at = rows.findIndex(r => `${r.view}:${r.path}` === this.sel), row = rows[at];
    const go = (i) => { const r = rows[Math.max(0, Math.min(rows.length - 1, i))]; if (r) this.select(r, cx); };
    const k = e.key;
    if (k === "escape") {
      if (this.menu) this.menu = null;
      else if (this.query) { this.input.set_value(""); this.query = ""; this.found = null; }
      else if (shared(PREVIEW_OPEN)) openOverlay({ mod: PREVIEW, kind: "window", key: PREVIEW, props: { ...shared(PREVIEW_OPEN), close: true } });
      else return;
    } else if (k === "down") go(at + 1);
    else if (k === "up") go(at < 0 ? 0 : at - 1);
    else if (k === "right" && row?.dir) row.open ? go(at + 1) : this.toggle(row, cx);
    else if (k === "left" && row) {
      if (row.dir && row.open) this.toggle(row, cx);
      else go(rows.findIndex(r => r.path === row.path.replace(/\/[^/]*$/, "") && r.view === row.view));
    } else if (k === "space" && row) row.dir ? this.toggle(row, cx) : this.preview(row, false);
    else if (k === "enter" && row) row.dir ? this.toggle(row, cx) : this.preview(row, true);
    else if (k === "/") this.input.focus();
    else if ((k === "menu" || (k === "f10" && e.modifiers?.shift)) && row) this.menu = { key: `${row.view}:${row.path}`, x: 24, y: 24 };
    else return;
    cx.stop_propagation();
    cx.notify();
  }

  rowView(row, t) {
    const status = this.repo?.status, top = this.fromTop(row.path, row.view), id = `${row.view}:${row.path}`;
    const mark = markOf(status, top), ignored = !mark && ignoredOf(status, top);
    const stats = row.dir ? this.repo?.stats.get(top) : null, lines = !row.dir ? this.repo?.lines.get(top) : null;
    const ink = mark === "?" || mark === "A" ? t.ansi2 : mark === "D" || mark === "U" ? t.ansi1 : mark === "M" ? t.ansi3 : null;
    const selected = this.sel === id, menu = this.menu?.key === id;
    const num = (n, color, sign) => n ? div().flex_none().text_color(color).child(`${sign}${n}`) : null;
    const dot = (n, color) => n ? h_flex().flex_none().gap(3).items_center().child(div().size(6).rounded_full().bg(color)).child(String(n)) : null;
    const right = h_flex().flex_none().gap(7).items_center().text_size(11).text_color(t.dim)
      .when(Boolean(stats), el => el.children([dot(stats.new, t.ansi2), dot(stats.modified, t.ansi3), dot(stats.deleted, t.ansi1),
        num(stats.add, t.ansi2, "+"), num(stats.del, t.ansi1, "−")].filter(Boolean)))
      .when(Boolean(lines), el => el.children([num(lines.add, t.ansi2, "+"), num(lines.del, t.ansi1, "−")].filter(Boolean)))
      .when(Boolean(mark) && !row.dir, el => el.child(div().w(10).flex_none().font_semibold().text_color(ink).child(mark)));
    const abs = this.abs(row);
    return h_flex().id(`file-${id}`).relative().h(26).flex_none().pl(8 + row.depth * 16).pr(8).gap(7).items_center().rounded(6).cursor_pointer()
      .when(selected, el => el.bg(t.selected ?? t.hover)).hover(s => s.bg(t.hover))
      .when(!row.dir, el => el.drag_paths([abs], { on: this.on ?? null }))
      .on_click((e, cx) => {
        this.handle.focus();
        if (row.dir) { this.select(row, cx); this.toggle(row, cx); }
        else if (e.click_count === 2) this.preview(row, !!(e.modifiers?.control || e.modifiers?.platform));
        else this.select(row, cx);
      })
      .on_mouse_down("right", (e, cx) => {
        const zoom = Number(settings().zoom) || 1, at = e.local_position ?? { x: 0, y: 0 };
        this.sel = id; this.menu = { key: id, x: at.x / zoom, y: at.y / zoom }; cx.notify();
      })
      .child(row.dir ? svg(`mods/files/chevron-${row.open ? "down" : "right"}.svg`).size(12).flex_none().text_color(t.dim) : div().w(12).flex_none())
      .child(svg(`mods/files/${row.dir ? "folder" : "file"}.svg`).size(14).flex_none().text_color(ignored ? t.dim : t.muted))
      .child(div().min_w(0).truncate().text_color(row.broken || ignored ? t.dim : ink ?? t.foreground)
        .when(mark === "D", el => el.line_through()).when(Boolean(row.link), el => el.italic()).child(row.name))
      .when(Boolean(row.link), el => el.child(div().id(`link-${id}`).flex_none().text_size(11).text_color(row.broken ? t.ansi1 : t.dim)
        .tooltip(row.broken ? `Link to ${row.link}, which is missing` : `Link to ${row.link}`).child("↗")))
      .child(div().flex_1())
      .child(right)
      .when(menu, el => el.child(Popup.new("files-ctx", div().size(1)).absolute().left(this.menu.x).top(this.menu.y).anchor("top_left")
        .content(this.menuView(t, row))));
  }

  header(t, bare) {
    const repo = this.repo, s = repo?.status, all = repo?.stats.get("");
    const changed = s ? s.files.size + s.untracked.size : 0;
    const tab = (id, label) => h_flex().id(`files-${id}`).h(22).px(9).gap(5).items_center().rounded(6).text_size(12).cursor_pointer()
      .when(this.view === id, el => el.bg(t.selected ?? t.hover).text_color(t.foreground).font_medium())
      .when(this.view !== id, el => el.text_color(t.muted).hover(st => st.text_color(t.foreground)))
      .on_click((_e, cx) => this.setView(id, cx)).child(label)
      .when(id === "changed" && changed > 0, el => el.child(div().text_color(t.dim).child(String(changed))));
    const total = all ? all.new + all.modified + all.deleted : 0;
    return v_flex().flex_none()
      .child(h_flex().h(bare ? 34 : 42).px(12).gap(8).items_center()
        .when(!bare, el => el.border_b(1).border_color(t.border))
        .child((bare ? div().font_medium() : div().font_semibold()).child("Files"))
        .when(Boolean(repo), el => el.child(h_flex().p(2).gap(2).rounded(8).bg(t.surface).border_1().border_color(t.border)
          .child(tab("all", "All")).child(tab("changed", "Changed"))))
        .child(div().flex_1().min_w(0).truncate().text_right().text_size(12).text_color(t.dim).child(this.root?.split(/[\\/]/).pop() ?? "")))
      .when(Boolean(this.gone), el => el.child(div().px(12).pb(6).text_size(11.5).text_color(t.dim).whitespace_normal()
        .child(`${this.gone} is gone; showing the space's folder.`)))
      .when(Boolean(repo), el => el.child(v_flex().px(12).pb(8).gap(5)
        .child(h_flex().gap(8).items_center().text_size(12)
          .child(svg("mods/workspace-chrome/branch.svg").size(12).flex_none().text_color(t.dim))
          .child(div().min_w(0).truncate().font_medium().child(s.branch ?? "detached"))
          .when(s.ahead > 0, el => el.child(div().flex_none().text_color(t.ansi2).child(`↑${s.ahead}`)))
          .when(s.behind > 0, el => el.child(div().flex_none().text_color(t.ansi1).child(`↓${s.behind}`)))
          .child(div().flex_1())
          .when(Boolean(all?.add), el => el.child(div().flex_none().text_color(t.ansi2).child(`+${all.add}`)))
          .when(Boolean(all?.del), el => el.child(div().flex_none().text_color(t.ansi1).child(`−${all.del}`))))
        .when(total > 0, el => el.child(h_flex().h(4).gap(2).children([[all.modified, t.ansi3], [all.new, t.ansi2], [all.deleted, t.ansi1]]
          .filter(([n]) => n).map(([n, color]) => div().h_full().rounded(2).bg(color).w(`${(n * 100) / total}%`)))))))
      .child(h_flex().mx(10).mb(6).h(30).px(8).gap(6).items_center().rounded(8).border_1()
        .border_color(this.searchFocused ? t.accent : t.border).bg(t.background)
        .child(div().text_size(12).text_color(t.dim).child("⌕"))
        .child(Input.new(this.input).flex_1().min_w(0).h(26).text_size(12.5).text_color(t.foreground))
        .when(Boolean(this.query), el => el.child(div().id("files-clear").text_color(t.dim).cursor_pointer().hover(st => st.text_color(t.foreground))
          .on_click((_e, cx) => { this.input.set_value(""); this.query = ""; this.found = null; cx.notify(); }).child("×")))
        .when(Boolean(repo), el => el.child(div().id("files-disk").px(5).h(20).flex().items_center().rounded(5).text_size(10.5).cursor_pointer()
          .bg(this.disk ? t.accent + "30" : "#00000000").text_color(this.disk ? t.accent : t.dim)
          .tooltip(this.disk ? "Searching the disk (ignored files too)\nClick to search git's files" : "Searching git's files\nClick to search the disk, ignored files too")
          .on_click((_e, cx) => { this.disk = !this.disk; this.known = null; this.find(cx); cx.notify(); })
          .child(this.disk ? "disk" : "git"))));
  }

  render(cx) {
    if (key() !== this.context?.key) this.refresh(cx);
    else this.refreshIfDue(cx);
    const t = theme(), bare = props()?.bare === true, view = this.shown();
    const { rows, truncated } = this.flatten();
    const empty = this.error || (this.loading && !rows.length ? "Loading files…"
      : view === "search" ? (this.found ? "No files match" : "Searching…")
      : view === "changed" ? "Nothing changed" : this.root ? "No files" : "No folder");
    return v_flex().id("files").size_full().min_h(0).overflow_hidden().text_color(t.foreground).text_size(13)
      .track_focus(this.handle).on_key_down((e, cx) => this.keys(e, cx))
      .when(!bare, el => el.rounded(10).bg(t.background).border_1().border_color(t.border))
      .child(this.header(t, bare))
      .child(v_flex().id("files-tree").flex_1().min_h(0).overflow_y_scrollbar().px(6).pb(6)
        .children(rows.map(r => this.rowView(r, t)))
        .when(!rows.length || Boolean(this.error), el => el.child(div().p(8).text_size(12).text_color(this.error ? t.ansi1 : t.dim).child(empty)))
        .when(truncated, el => el.child(div().p(8).text_size(11).text_color(t.dim)
          .child(view === "search" ? `Showing the first ${FOUND} matches` : "Showing the first 2,000 changed paths")))
        .when(this.limited && view === "all", el => el.child(div().p(8).text_size(11).text_color(t.dim).child("File list limited to 500 entries per folder and 5,000 total"))));
  }
}
