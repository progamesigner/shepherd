// Spaces for the merged sidebar list: each space's git (branch, ahead/behind,
// uncommitted changes, its repo), worktrees under their checkout, machines and their reconnect, the stable
// avatar colors. Moved here from the "shepherd-spaces" mod (itself cloned from
// Herdr's shipped "spaces" mod, 0.1.12, Apache License 2.0), which this list replaces.

import { checkout } from "./git.js";
import { keys } from "./data.js";
import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { spaces, machines, panes, hc, exec, shared, setShared, watchFolder, window } from "herdr";

// Pane order decides which checkout represents a space, even when tab order differs.
function locations(sp, ps, previous, visit) {
  const tabs = new Map(), paths = new Map();
  for (const s of sp) for (const tab of s.tabs ?? []) tabs.set(tab.id, s.id);
  for (const p of ps) {
    const id = tabs.get(p.tab);
    if (id == null || !p.terminal) continue;
    if (p.cwd && !paths.has(id)) paths.set(id, p.cwd);
    visit?.(p, id);
  }
  for (const s of sp) {
    const cwd = paths.get(s.id) || s.folder, machine = s.machine ?? null;
    if (!cwd) continue;
    const old = previous.get(s.id);
    paths.set(s.id, old?.cwd === cwd && old.machine === machine ? old
      : { machine, cwd, key: JSON.stringify([machine, cwd]) });
  }
  return paths;
}

// Changes made outside Herdr (an editor's save, a commit in another app): looked
// for this often, in repos the list shows, while the window is in front.
const FALLBACK = 60000;

// What a stored color name looks like on an avatar (the same in every mod
// that draws space avatars): one strong color per hue, light and dark alike.
export const MARK = { ansi6: "#22a99a", ansi3: "#e3814f", ansi4: "#5b8def", ansi5: "#8b7cf6", ansi2: "#3fae6a", ansi1: "#d9649a" };
const PALETTE = ["ansi6", "ansi3", "ansi4", "ansi5", "ansi2", "ansi1"];

// Each space keeps its color; a new one takes the least used.
export function assignColors(sp) {
  const stored = shared("space.colors") ?? {}, kept = Object.create(null);
  const count = Object.fromEntries(PALETTE.map(color => [color, 0]));
  for (const { id } of sp) if (stored[id]) {
    kept[id] = stored[id];
    if (Object.hasOwn(count, kept[id])) count[kept[id]]++;
  }
  let changed = Object.keys(kept).length !== Object.keys(stored).length;
  for (const { id, name } of sp) if (!kept[id] && name !== "~") {
    kept[id] = PALETTE.reduce((best, c) => count[c] < count[best] ? c : best);
    count[kept[id]]++;
    changed = true;
  }
  if (changed) setShared("space.colors", kept);
  return (t, id) => {
    const color = kept[id] ?? "ansi6";
    return color.startsWith("#") ? color : (MARK[color] ?? t[color]);
  };
}

export class SpaceState {
  constructor(cx) {
    this.git = {}; // location -> { name, branch, ahead, behind, dirty, repo, linked }, null: not a repo
    this.checked = {}; // location -> when it was last looked at
    this.unsure = new Set(); // locations git couldn't answer for (a machine away)
    this.pending = new Set(); // locations to look at next
    this.busy = {}; // pane -> an agent working or a program in front of its shell
    this.ready = {}; // machine -> its layout was readable at the last look
    this.at = new Map(); // space -> its location at the last look
    this.watching = new Set(); // local repos' git folders
    // Spaces made while this runs wait (at most a moment) for their git, so a
    // worktree appears under its repo instead of jumping there.
    this.shown = new Set(spaces().map((s) => s.id));
    this.born = {};
    this.machines = [];
    this.reconnecting = JSON.parse(localStorage.getItem("machines.reconnecting") ?? "{}");
    for (const state of Object.values(this.reconnecting)) state.busy = false;
    this.foldedMachines = new Set(JSON.parse(localStorage.getItem("machines.folded") ?? "[]"));
    this.refreshMachines(cx);
    cx.timer.every(15000, (cx) => this.refreshMachines(cx));
    // `git status` walks the whole tree, on another machine a process there:
    // only when its answer could have changed (see `due`).
    cx.timer.every(250, (cx) => this.checkNew(cx));
  }

  checkNew(cx) {
    const now = Date.now();
    const sp = spaces();
    for (const s of sp) if (!this.shown.has(s.id)) this.born[s.id] ??= now;
    const due = this.due(now, sp, panes());
    if (due.size) this.refreshGit(due, cx);
    if (sp.some((s) => !this.shown.has(s.id))) cx.notify();
  }

  // Places whose git could have changed: new ones (a new space, a cd), where a
  // command or an agent's turn just ended (a checkout, a commit, edits), those on
  // a machine that is back, and repos in view whose fallback is due.
  due(now, sp, ps) {
    const due = new Set(), finished = new Set(), busy = Object.create(null);
    const at = locations(sp, ps, this.at, (p, id) => {
      busy[p.pane] = p.status === "working" || !(p.program?.shell || p.program?.agent);
      if (this.busy[p.pane] && !busy[p.pane]) finished.add(id);
    });
    const reconnected = new Set();
    for (const m of machines()) {
      const ready = m.layout === "ready";
      if (ready && this.ready[m.name] === false) reconnected.add(m.name);
      this.ready[m.name] = ready;
    }
    const active = window()?.active;
    for (const s of sp) {
      const k = at.get(s.id)?.key, machine = s.machine ?? null;
      if (!k) continue;
      if (!(k in this.git) || (this.at.has(s.id) && this.at.get(s.id).key !== k) || reconnected.has(machine)
        || (active && !this.foldedMachines.has(machine) && (this.git[k] || this.unsure.has(k))
          && now - (this.checked[k] ?? 0) > FALLBACK)) due.add(k);
    }
    if (finished.size) {
      const keys = new Set([...at.values()].map(place => place.key));
      for (const id of finished) if (at.has(id)) this.sameRepo(at.get(id).key, keys).forEach(k => due.add(k));
    }
    this.busy = busy;
    this.at = at;
    return due;
  }

  // `key` and the other places in its repo (a commit there moves their ahead/behind).
  sameRepo(key, keys) {
    const repo = this.git[key]?.repo;
    return [key, ...(repo ? [...keys].filter((k) => this.git[k]?.repo === repo) : [])];
  }

  refreshMachines(cx) {
    cx.spawn(async (cx) => {
      try {
        const r = await hc(["machine", "ls", "--json"]);
        if (r.code === 0) this.machines = (JSON.parse(r.stdout).machines ?? []).filter((m) => !m.temporary);
      } catch {}
      cx.notify();
    });
  }

  rebuilt(machine) {
    return machine?.state === "unreachable" && /^a different core answers there \("[^"]+"\)$/.test(machine.why ?? "");
  }

  reconnect(machine, cx) {
    const name = machine.name;
    if (this.reconnecting[name]?.busy) return;
    const state = (this.reconnecting[name] ??= { machine, removed: false });
    state.busy = true;
    state.error = null;
    localStorage.setItem("machines.reconnecting", JSON.stringify(this.reconnecting));
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const ask = async (args) => {
          const r = await hc([...args, "--json"]);
          if (r.code !== 0) {
            let error;
            try { error = JSON.parse(r.stdout || r.stderr).error?.message; } catch {}
            throw new Error(error || r.stderr || r.stdout || "Couldn't connect.");
          }
        };
        if (!state.removed) {
          await ask(["machine", "rm", name]);
          state.removed = true;
          localStorage.setItem("machines.reconnecting", JSON.stringify(this.reconnecting));
        }
        const args = ["machine", "add"];
        if (machine.via) args.push("--via", machine.target);
        else args.push(machine.target);
        args.push("--name", name);
        if (machine.session) args.push("--session", machine.session);
        if (machine.temporary) args.push("--temp");
        await ask(args);
        this.foldedMachines.delete(name);
        localStorage.setItem("machines.folded", JSON.stringify([...this.foldedMachines]));
        delete this.reconnecting[name];
      } catch (e) {
        state.error = String(e.message ?? e);
        state.busy = false;
      }
      localStorage.setItem("machines.reconnecting", JSON.stringify(this.reconnecting));
      this.refreshMachines(cx);
      cx.notify();
    });
  }

  toggleMachine(m) {
    this.foldedMachines.has(m) ? this.foldedMachines.delete(m) : this.foldedMachines.add(m);
    localStorage.setItem("machines.folded", JSON.stringify([...this.foldedMachines]));
  }

  // One look at a time, each place once however often it was asked for meanwhile.
  refreshGit(keys, cx) {
    for (const k of keys) this.pending.add(k);
    if (this.refreshing) return;
    this.refreshing = true;
    cx.spawn(async (cx) => {
      while (this.pending.size) {
        const keys = [...this.pending];
        this.pending.clear();
        for (const key of keys) await this.check(key, cx);
      }
      const used = new Set(Object.values(this.git).filter(Boolean).map((g) => JSON.parse(g.repo)).filter(([on]) => !on).map(([, repo]) => repo));
      for (const repo of this.watching) if (!used.has(repo)) this.watching.delete(repo);
      this.refreshing = false;
      this.share();
      cx.notify();
    });
  }

  // One place's git: branch, ahead/behind, how many paths `git status` lists, its repo.
  async check(key, cx) {
    const [on, cwd] = JSON.parse(key);
    this.checked[key] = Date.now();
    this.unsure.delete(key);
    try {
      const { info, repo, retry } = await checkout(exec, { on, cwd });
      if (retry) this.unsure.add(key);
      this.git[key] = info;
      if (!on && info) this.watch(repo, cx);
    } catch {
      // Couldn't ask (the machine is away): keep what it showed, look again later.
      this.git[key] ??= null;
      this.unsure.add(key);
    }
  }

  // Each space's git for Overview, which can't import this file; set only when it changed.
  share() {
    const sp = spaces(), at = locations(sp, panes(), this.at), out = {};
    for (const s of sp) {
      const g = this.git[at.get(s.id)?.key];
      if (g) out[s.id] = { branch: g.branch, ahead: g.ahead, behind: g.behind, dirty: g.dirty };
    }
    const text = JSON.stringify(out);
    if (text !== JSON.stringify(shared(keys.git) ?? {})) setShared(keys.git, out);
  }

  watch(repo, cx) {
    if (this.watching.has(repo)) return;
    this.watching.add(repo);
    cx.spawn(async (cx) => {
      try {
        while (this.watching.has(repo)) {
          await watchFolder(repo);
          const mine = JSON.stringify([null, repo]);
          if (this.watching.has(repo)) this.refreshGit(Object.keys(this.git).filter((k) => this.git[k]?.repo === mine), cx);
        }
      } catch { this.watching.delete(repo); }
    });
  }

  // Spaces in order, each worktree space moved under its main checkout's:
  // [{ w, i, g, tree }], i its index in spaces(), tree "├─"/"└─" for a worktree.
  ordered(sp, ps) {
    const at = locations(sp, ps, this.at), list = [];
    sp.forEach((w, i) => {
      const k = at.get(w.id)?.key;
      if (!this.shown.has(w.id) && !(k in this.git) && Date.now() - (this.born[w.id] ??= Date.now()) <= 1500) return;
      this.shown.add(w.id);
      list.push({ w, i, g: this.git[k] ?? null });
    });
    const mains = new Set(list.filter(r => r.g && !r.g.linked).map(r => r.g.repo));
    const nested = r => r.g?.linked && mains.has(r.g.repo);
    const kids = new Map(), out = [];
    for (const r of list) if (nested(r)) {
      if (!kids.has(r.g.repo)) kids.set(r.g.repo, []);
      kids.get(r.g.repo).push(r);
    }
    for (const r of list) {
      if (nested(r)) continue;
      out.push({ ...r, tree: null });
      const group = kids.get(r.g?.repo);
      group?.forEach((k, i) => out.push({ ...k, tree: i === group.length - 1 ? "└─" : "├─" }));
      kids.delete(r.g?.repo);
    }
    return out;
  }

  // Machines other than this computer that the list shows a header for, sorted.
  remotes(rows) {
    return [...new Set([...rows.map((r) => r.w.machine).filter(Boolean), ...this.machines.map((m) => m.name), ...Object.keys(this.reconnecting)])].sort();
  }

  // Machines in the order they were dragged into (shared("machines.order"), "" for this
  // computer), the rest after them: this computer first, then by name.
  orderMachines(list) {
    const saved = shared("machines.order") ?? [];
    const at = (m) => { const i = saved.indexOf(m ?? ""); return i < 0 ? Infinity : i; };
    const byName = (a, b) => (a === null ? -1 : b === null ? 1 : a.localeCompare(b));
    return [...list].sort((a, b) => (at(a) === at(b) ? byName(a, b) : at(a) - at(b)));
  }

  // `from` dropped on `to`, in `shown` (the order on screen): it takes `to`'s place.
  moveMachine(from, to, shown) {
    const order = shown.map((m) => m ?? "");
    const a = order.indexOf(from ?? ""), b = order.indexOf(to ?? "");
    if (a < 0 || b < 0 || a === b) return;
    order.splice(b, 0, order.splice(a, 1)[0]);
    setShared("machines.order", order);
  }

  loading(m) {
    const layout = machines().find((k) => k.name === m)?.layout;
    return layout === "loading" || (!layout && this.machines.some((k) => k.name === m && k.state === "connected"))
      || spaces().some((s) => (s.machine ?? null) === m && !this.shown.has(s.id));
  }
}

// Only what's unusual: "herdr · spike ↑2 ↓1 ±3". The repo or branch goes when the
// name already says it (a worktree is named after its branch), and master/main go.
export function gitTail(t, g, tree, name) {
  const raw = g.branch ?? "detached";
  const same = (a) => a.toLowerCase() === name.toLowerCase();
  const branch = same(raw) || raw === "master" || raw === "main" ? "" : raw;
  const repo = tree || same(g.name) ? "" : g.name;
  const at = [repo, branch].filter(Boolean).join(" · ");
  return h_flex()
    .min_w(0)
    .gap(5)
    .justify_end()
    .items_center()
    .text_size(11.5)
    .text_color(t.dim)
    .when(Boolean(at), (el) => el.child(div().min_w(0).truncate().child(at)))
    .when(g.ahead > 0, (el) => el.child(div().flex_none().text_color(t.ansi2).child(`↑${g.ahead}`)))
    .when(g.behind > 0, (el) => el.child(div().flex_none().text_color(t.ansi1).child(`↓${g.behind}`)))
    .when(g.dirty > 0, (el) => el.child(div().flex_none().text_color(t.muted).child(`±${g.dirty}`)));
}

export const chevron = (open) => svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(11).flex_none();
