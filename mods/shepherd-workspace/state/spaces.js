// Space Git scheduling, worktree nesting, machine reconnects, and stable space colors.

import { checkout, review } from "../../../core/git.js";
import { SHARED, checkoutKey } from "../../../core/protocol.js";
import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { spaces, machines, panes, hc, exec, shared, setShared, watchFolder, window } from "herdr";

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

const FALLBACK = 60000;
const REVIEW_MS = 5 * 60000;
export const MARK = { ansi6: "#22a99a", ansi3: "#e3814f", ansi4: "#5b8def", ansi5: "#8b7cf6", ansi2: "#3fae6a", ansi1: "#d9649a" };
const PALETTE = ["ansi6", "ansi3", "ansi4", "ansi5", "ansi2", "ansi1"];

export function assignColors(sp) {
  const stored = shared(SHARED.spaceColors) ?? {}, kept = Object.create(null);
  const count = Object.fromEntries(PALETTE.map(color => [color, 0]));
  for (const { id } of sp) if (stored[id]) {
    kept[id] = stored[id];
    if (Object.hasOwn(count, kept[id])) count[kept[id]]++;
  }
  let changed = Object.keys(kept).length !== Object.keys(stored).length;
  for (const { id, name } of sp) if (!kept[id] && name !== "~") {
    kept[id] = PALETTE.reduce((best, c) => (count[c] < count[best] ? c : best));
    count[kept[id]]++;
    changed = true;
  }
  if (changed) setShared(SHARED.spaceColors, kept);
  return (t, id) => {
    const color = kept[id] ?? "ansi6";
    return color.startsWith("#") ? color : (MARK[color] ?? t[color]);
  };
}

export class SpaceState {
  constructor(cx) {
    this.git = {};
    this.reviews = new Map();
    this.paths = new Set();
    this.checked = {};
    this.unsure = new Set();
    this.pending = new Set();
    this.busy = {};
    this.ready = {};
    this.at = new Map();
    this.watching = new Set();
    this.shown = new Set(spaces().map(s => s.id));
    this.born = {};
    this.machines = [];
    this.reconnecting = JSON.parse(localStorage.getItem("machines.reconnecting") ?? "{}");
    for (const state of Object.values(this.reconnecting)) state.busy = false;
    this.foldedMachines = new Set(JSON.parse(localStorage.getItem("machines.folded") ?? "[]"));
    this.refreshMachines(cx);
    cx.timer.every(15000, cx => this.refreshMachines(cx));
    cx.timer.every(250, cx => this.checkNew(cx));
  }

  checkNew(cx) {
    const now = Date.now();
    const sp = spaces();
    for (const s of sp) if (!this.shown.has(s.id)) this.born[s.id] ??= now;
    const due = this.due(now, sp, panes());
    if (due.size) this.refreshGit(due, cx);
    if (sp.some(s => !this.shown.has(s.id))) cx.notify();
  }

  due(now, sp, ps) {
    const due = new Set(), finished = new Set(), busy = Object.create(null), paths = new Set();
    const at = locations(sp, ps, this.at, (p, id) => {
      const key = checkoutKey(p);
      if (key) paths.add(key);
      busy[p.pane] = p.status === "working" || !(p.program?.shell || p.program?.agent);
      if (this.busy[p.pane] && !busy[p.pane]) {
        finished.add(id);
        if (key) due.add(key);
      }
    });
    const reconnected = new Set();
    for (const m of machines()) {
      const ready = m.layout === "ready";
      if (ready && this.ready[m.name] === false) reconnected.add(m.name);
      this.ready[m.name] = ready;
    }
    const active = window()?.active;
    for (const s of sp) {
      const k = at.get(s.id)?.key;
      if (!k) continue;
      paths.add(k);
    }
    for (const key of paths) {
      const [on] = JSON.parse(key);
      if (!this.paths.has(key) || reconnected.has(on) ||
          (active && !this.foldedMachines.has(on) && (this.git[key] || this.unsure.has(key))
            && now - (this.checked[key] ?? 0) > FALLBACK)) due.add(key);
    }
    this.paths = paths;
    if (finished.size) {
      const keys = new Set([...at.values()].map(place => place.key));
      for (const id of finished) if (at.has(id)) this.sameRepo(at.get(id).key, keys).forEach(k => due.add(k));
    }
    this.busy = busy;
    this.at = at;
    return due;
  }

  sameRepo(key, keys) {
    const repo = this.git[key]?.repo;
    return [key, ...(repo ? [...keys].filter(k => this.git[k]?.repo === repo) : [])];
  }

  refreshMachines(cx) {
    cx.spawn(async cx => {
      try {
        const r = await hc(["machine", "ls", "--json"]);
        if (r.code === 0) this.machines = (JSON.parse(r.stdout).machines ?? []).filter(m => !m.temporary);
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
    cx.spawn(async cx => {
      try {
        const ask = async args => {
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

  refreshGit(keys, cx) {
    for (const k of keys) this.pending.add(k);
    if (this.refreshing) return;
    this.refreshing = true;
    cx.spawn(async cx => {
      while (this.pending.size) {
        const batch = [...this.pending];
        this.pending.clear();
        for (const key of batch) await this.check(key, cx);
      }
      const used = new Set(Object.values(this.git).filter(Boolean).map(g => JSON.parse(g.repo)).filter(([on]) => !on).map(([, repo]) => repo));
      for (const repo of this.watching) if (!used.has(repo)) this.watching.delete(repo);
      this.refreshing = false;
      this.share();
      cx.notify();
    });
  }

  async check(key, cx) {
    const [on, cwd] = JSON.parse(key);
    this.checked[key] = Date.now();
    this.unsure.delete(key);
    try {
      const { info, repo, retry } = await checkout(exec, { on, cwd });
      if (retry) this.unsure.add(key);
      this.git[key] = info;
      if (!on && info) this.watch(repo, cx);
      if (info?.branch && info.branch !== "(detached)") this.refreshReview(info, { on, cwd }, cx);
    } catch {
      this.git[key] = null;
      this.unsure.add(key);
    }
  }

  refreshReview(info, location, cx) {
    const key = JSON.stringify([info.repo, info.branch]);
    const previous = this.reviews.get(key);
    if (previous && Date.now() < previous.expires) return;
    const entry = { expires: Date.now() + REVIEW_MS, value: null };
    this.reviews.set(key, entry);
    cx.spawn(async cx => {
      entry.value = await review(exec, location, info.branch);
      this.share();
      cx.notify();
    });
  }

  share() {
    const sp = spaces(), at = locations(sp, panes(), this.at), out = {};
    for (const s of sp) {
      const g = this.git[at.get(s.id)?.key];
      if (g) out[s.id] = { branch: g.branch, ahead: g.ahead, behind: g.behind, dirty: g.dirty };
    }
    const reviews = {};
    for (const key of this.paths) {
      const g = this.git[key];
      if (!g) continue;
      const entry = this.reviews.get(JSON.stringify([g.repo, g.branch]));
      const value = entry && Date.now() < entry.expires ? entry.value : null;
      g.pr = value?.pr;
      g.ci = value?.ci;
      if (value) reviews[key] = { branch: g.branch, ...value };
    }
    if (JSON.stringify(reviews) !== JSON.stringify(shared(SHARED.reviews))) setShared(SHARED.reviews, reviews);
    const text = JSON.stringify(out);
    if (text !== JSON.stringify(shared(SHARED.spacesGit) ?? {})) setShared(SHARED.spacesGit, out);
  }

  watch(repo, cx) {
    if (this.watching.has(repo)) return;
    this.watching.add(repo);
    cx.spawn(async cx => {
      try {
        while (this.watching.has(repo)) {
          await watchFolder(repo);
          const mine = JSON.stringify([null, repo]);
          if (this.watching.has(repo)) this.refreshGit(Object.keys(this.git).filter(k => this.git[k]?.repo === mine), cx);
        }
      } catch { this.watching.delete(repo); }
    });
  }

  ordered(sp, ps) {
    const at = locations(sp, ps, this.at), list = [];
    sp.forEach((w, i) => {
      const k = at.get(w.id)?.key;
      if (!this.shown.has(w.id) && !(k in this.git) && Date.now() - (this.born[w.id] ??= Date.now()) <= 1500) return;
      this.shown.add(w.id);
      list.push({ w, i, cwd: at.get(w.id)?.cwd, g: this.git[k] ?? null });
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

  remotes(rows) {
    return [...new Set([...rows.map(r => r.w.machine).filter(Boolean), ...this.machines.map(m => m.name), ...Object.keys(this.reconnecting)])].sort();
  }

  orderMachines(list) {
    const saved = shared("machines.order") ?? [];
    const at = m => { const i = saved.indexOf(m ?? ""); return i < 0 ? Infinity : i; };
    const byName = (a, b) => (a === null ? -1 : b === null ? 1 : a.localeCompare(b));
    return [...list].sort((a, b) => (at(a) === at(b) ? byName(a, b) : at(a) - at(b)));
  }

  moveMachine(from, to, shown) {
    const order = shown.map(m => m ?? "");
    const a = order.indexOf(from ?? ""), b = order.indexOf(to ?? "");
    if (a < 0 || b < 0 || a === b) return;
    order.splice(b, 0, order.splice(a, 1)[0]);
    setShared("machines.order", order);
  }

  loading(m) {
    const layout = machines().find(k => k.name === m)?.layout;
    return layout === "loading" || (!layout && this.machines.some(k => k.name === m && k.state === "connected"))
      || spaces().some(s => (s.machine ?? null) === m && !this.shown.has(s.id));
  }
}

export function gitTail(t, g) {
  return h_flex().flex_none().gap(5).items_center().text_size(11.5)
    .when(g.ahead > 0, el => el.child(div().flex_none().text_color(t.ansi2).child(`↑${g.ahead}`)))
    .when(g.behind > 0, el => el.child(div().flex_none().text_color(t.ansi1).child(`↓${g.behind}`)))
    .when(g.dirty > 0, el => el.child(div().flex_none().text_color(t.muted).child(`±${g.dirty}`)));
}

export const chevron = open => svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(11).flex_none();
