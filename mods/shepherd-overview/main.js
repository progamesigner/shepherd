import { View, div, image, svg } from "gpui-kit";
import { h_flex, v_flex, Input, InputState, TextareaState, Textarea, Popover, Popup, ScrollHandle } from "gpui-base";
import { agents, closeOverlay, exec, hc, knownAgents, machines, openOverlay, panes, props, run, settings, shared, spaces, terminals, theme, window } from "herdr";
import { delivery, inventorySteps } from "./scene.js";
import { CLASH, INK, button, character, elapsed, fuel, signal, waiting } from "./overview.js";
import { FILTERS, HANDOFF, avatar, model, overviewView, readingOrder, rowBox } from "./cards.js";
import { parseScreen, paragraphs } from "./screen.js";
import { changeRows } from "./changes.js";
import { accountLine, accountOf, accounts, ownQuota, quotaPill, quotaRail, spent } from "./quota.js";

const key = e => JSON.stringify([e.from, e.to, e.at, e.title]);
const words = { blocked: "Needs you", error: "Error", working: "Working", done: "Done", idle: "Idle", terminal: "Running" };
// A keyboard key drawn as a small cap.
const cap = (text, t) => div().h(16).min_w(16).px(4).rounded(4).flex().items_center().justify_center()
  .bg(t.background).border_1().border_color(t.border).text_size(10).text_color(t.muted).child(text);
const PR_STATE = { approved: "Approved", changes_requested: "Changes requested", pending: "Waiting for review", draft: "Draft" };
function openURL(url) {
  if (typeof url !== "string" || !/^https:\/\//.test(url)) return;
  const platform = window()?.platform;
  const [command, args] = platform === "macos" ? ["open", [url]] : platform === "windows" ? ["explorer.exe", [url]] : ["xdg-open", [url]];
  exec(command, args).catch(() => {});
}
// Whether every typed word is in the agent's name, space or machine (with `all`, its program and activity too).
const matches = (x, words, all) => {
  const hay = [x.label, x.space?.name, x.machine, all && x.program?.name, all && x.activity].join(" ").toLowerCase();
  return words.every(w => hay.includes(w));
};
// One `git status --porcelain=v2` entry: its path and what happened to it.
function file(line) {
  const f = line.split(" "), kind = f[0];
  const path = kind === "?" ? line.slice(2) : kind === "1" ? f.slice(8).join(" ")
    : kind === "2" ? f.slice(9).join(" ").split("\t")[0] : kind === "u" ? f.slice(10).join(" ") : null;
  if (!path) return null;
  const xy = f[1] ?? "";
  return { path, mark: kind === "?" ? "new" : kind === "u" ? "conflict" : kind === "2" ? "renamed"
    : xy.includes("D") ? "deleted" : xy.includes("A") ? "added" : "modified" };
}
// A place the agent runs in (its machine, its space), as a small quiet tag.
const place = (text, t) => div().h(20).px(7).rounded(5).flex().items_center().bg(t.raised).text_color(t.foreground).child(text);
const machineOf = id => id.includes("/") ? id.slice(0, id.indexOf("/")) : null;
// With --on, the remote core names its terminals without the machine prefix.

// Token counts the way the agents print them: 412k, 1M.
const kilo = n => n >= 1e6 ? +(n / 1e6).toFixed(n % 1e6 ? 1 : 0) + "M" : n >= 1000 ? Math.round(n / 1000) + "k" : String(Math.max(0, n));

export default class Overview extends View {
  init(_props, cx) {
    this.focus = cx.focus_handle();
    this.focus.focus();
    this.width = 900;
    this.selected = null;
    this.filter = null;
    this.quietOpen = new Set();
    this.foldedDirs = new Set(); // folders folded in the changed files
    this.placed = new Map(); // Which masonry stack each space card went to, so it stays there.
    // Sizes the last layout reported, to find where a row is and scroll it into view.
    this.sizes = new Map();
    this.scroll = ScrollHandle.new();
    this.reveal = 0;
    this.seen = new Map();
    this.trips = new Map();
    this.opened = Date.now();
    // When Overview was last on screen: what changed since then is what happened while you were away.
    let seen = 0;
    try { seen = Number(localStorage.getItem("overview.seen")); } catch { /* No storage: no away list. */ }
    this.awayFrom = seen && this.opened - seen > 60000 ? seen : null;
    this.mode = "one";
    this.templates = new Map();
    this.input = TextareaState.new({ placeholder: "Type a message or a task", rows: 2 });
    this.input.on("submit", (_e, cx) => this.submit(cx));
    this.input.on("focus", () => { this.typing = true; });
    this.input.on("blur", () => { this.typing = false; });
    this.screen = null;
    this.include = true;
    // The right-click menu's one text field: a new space's folder, or a space's or tab's new name.
    this.field = InputState.new({});
    this.field.on("change", (_e, cx) => cx.notify());
    this.field.on("submit", (_e, cx) => this.saveName(cx));
    this.field.on("focus", () => { this.typing = true; });
    this.field.on("blur", () => { this.typing = false; });
    this.find = TextareaState.new({ placeholder: "Find an agent by name, space or machine", rows: 1 });
    this.find.on("change", (_e, cx) => cx.notify());
    this.find.on("submit", (_e, cx) => { const [first] = this.candidates(); if (first) { this.forwardTo = first.id; cx.notify(); } });
    this.find.on("focus", () => { this.typing = true; });
    this.find.on("blur", () => { this.typing = false; });
    // `/` finds any agent by name, space, machine, program or what it is doing.
    this.search = InputState.new({ placeholder: "Find an agent by name, space, machine, program or activity" });
    this.search.on("change", (_e, cx) => { this.hit = 0; cx.notify(); });
    this.search.on("submit", (_e, cx) => this.found(this.matches()[this.hit ?? 0], cx));
    this.search.on("focus", () => { this.typing = true; });
    this.search.on("blur", () => { this.typing = false; });
    // One timer drives the periodic work: templates, redraws, the open agent's screen and git.
    let tick = 0;
    cx.timer.every(1000, cx => {
      tick++;
      if (tick % 3 === 0) for (const x of machines()) if (x.layout === "ready") this.loadTemplates(x.name, cx);
      if (!window()?.visible) return;
      if (tick % 2 === 0) try { localStorage.setItem("overview.seen", String(Date.now())); } catch { /* Not kept. */ }
      // Labels (activity, handoffs, context) change without redrawing the view, so look again often.
      if (tick % 2 === 0) cx.notify();
      // The open agent's screen every 3 s, its git every 10 s.
      if (!this.selected || tick % 3) return;
      this.read(this.selected, cx);
      if (!this.git || this.git.id !== this.selected || Date.now() - this.git.at > 10000) this.readGit(this.snapshotDesks?.desks.get(this.selected), cx);
    });
    // Loaded up front: a load started from render never settles.
    for (const name of new Set([null, ...machines().map(x => x.name)])) this.loadTemplates(name, cx);
  }

  // Templates live on each machine; a new sub-agent starts from one on its parent's machine.
  async loadTemplates(machine, cx) {
    if (this.templates.has(machine)) return;
    this.templates.set(machine, []);
    try {
      const r = await hc([...(machine ? ["exec", "--on", machine, "hc"] : []), "templates", "--json"]);
      this.templates.set(machine, JSON.parse(r.stdout).templates.map(x => ({ name: x.name, about: x.description ?? "" })));
      cx.notify();
    } catch { cx.timer.after(60000, () => this.templates.delete(machine)); } // Not reachable now: try again later.
  }

  snapshot(allSpaces, cx) {
    if (this.building || Date.now() < this.refreshAfter) return this.snapshotDesks;
    const terms = terminals();
    const steps = inventorySteps(allSpaces, panes(), terms, agents());
    if (terms.length < 128) {
      this.snapshotDesks = steps.next().value;
      return this.snapshotDesks;
    }
    this.building = true;
    const advance = cx => {
      const result = steps.next();
      if (!result.done) { cx.timer.after(8, advance); return; }
      this.snapshotDesks = result.value;
      this.building = false;
      this.refreshAfter = Date.now() + 3000;
      cx.timer.after(3010, cx => cx.notify());
      cx.notify();
    };
    cx.timer.after(1, advance);
    return this.snapshotDesks;
  }

  // A handoff from the last minute, or one arriving while Overview is open, shows for a few seconds.
  arrivals(desks, cx) {
    const next = new Map();
    for (const desk of desks.values()) {
      const event = delivery(desk, desks);
      if (!event) continue;
      const id = key(event);
      next.set(desk.id, id);
      if (this.seen.get(desk.id) !== id && event.at >= this.opened - 60000) {
        this.trips.set(event.to, event);
        cx.timer.after(8000, cx => { if (this.trips.get(event.to) === event) { this.trips.delete(event.to); cx.notify(); } });
      }
    }
    this.seen = next;
  }

  // `reveal`: picked without the pointer (keys, search, the away list), so scroll it into view.
  select(d, cx, reveal = false) {
    if (reveal && d) this.reveal = 3; // A few layouts: opening the drawer narrows the cards.
    if ((d?.id ?? null) !== this.selected) this.screen = null;
    this.selected = d?.id ?? null;
    this.ending = null;
    this.note = null;
    this.mode = "one";
    this.forwardTo = null;
    this.choosing = false;
    this.find.set_value("");
    this.input.set_value("");
    if (d) { this.read(d.id, cx); this.readGit(d, cx); }
    cx.notify();
  }

  // Its checkout's git: branch, upstream, ahead/behind and how many files changed.
  async readGit(d, cx) {
    if (!d?.cwd || this.gitBusy) return;
    this.gitBusy = true;
    const g = { id: d.id, at: Date.now(), repo: false, changed: 0, files: [] };
    try {
      const r = await exec("git", ["--no-optional-locks", "-c", "core.fsmonitor=false", "status", "--porcelain=v2", "--branch"],
        { cwd: d.cwd, on: machineOf(d.id), timeout: 8000 });
      g.repo = r.code === 0;
      // Status paths start at the repo's top, which a preview needs to find them.
      if (g.repo) g.top = (await exec("git", ["rev-parse", "--show-toplevel"], { cwd: d.cwd, on: machineOf(d.id), timeout: 8000 })).stdout.trim();
      if (g.repo) for (const line of r.stdout.split("\n")) {
        if (line.startsWith("# branch.head ")) g.head = line.slice(14);
        else if (line.startsWith("# branch.upstream ")) g.upstream = line.slice(18);
        else if (line.startsWith("# branch.ab ")) [g.ahead, g.behind] = line.slice(12).split(" ").map(x => Math.abs(Number(x)) || 0);
        else if (line.trim() && !line.startsWith("#")) { g.changed++; const f = file(line); if (f) g.files.push(f); }
      }
      // Lines added and removed, against the last commit (untracked files have none).
      const n = g.changed ? await exec("git", ["--no-optional-locks", "diff", "--numstat", "HEAD"], { cwd: d.cwd, on: machineOf(d.id), timeout: 8000 }) : null;
      const counts = new Map((n?.code === 0 ? n.stdout : "").split("\n").map(l => l.split("\t")).filter(x => x.length >= 3)
        .map(([a, r, ...p]) => [p.join("\t"), { add: Number(a), del: Number(r) }]));
      for (const f of g.files) Object.assign(f, counts.get(f.path) ?? {});
    } catch { /* Not reachable: shows no git. */ }
    this.git = g;
    this.gitBusy = false;
    cx.notify();
  }

  // A changed file in shepherd-preview, as a dialog so it sits above Overview; Esc closes it.
  preview(g, f, d) {
    openOverlay({ mod: "shepherd-preview", kind: "dialog", width: 1100, height: 760,
      props: { path: g.top + "/" + f.path, on: machineOf(d.id) } });
  }

  async read(id, cx) {
    if (this.reading) return;
    this.reading = true;
    try {
      const r = await hc(["read", id, "--json"]);
      const d = this.snapshotDesks?.desks.get(id);
      if (r.code === 0 && this.selected === id) { this.screen = { id, ...parseScreen(JSON.parse(r.stdout).text, d && waiting(d)) }; cx.notify(); }
    } catch { /* Gone or unreachable: keep what was shown. */ }
    this.reading = false;
  }

  // Agents waiting on you, longest wait first: the drawer steps through them.
  queue() {
    return [...(this.snapshotDesks?.desks.values() ?? [])].filter(waiting).sort((a, b) => (a.since ?? 0) - (b.since ?? 0));
  }

  // Agents to forward the open one's words to: matches for the search, its space first, then its machine.
  candidates() {
    const d = this.snapshotDesks?.desks.get(this.selected);
    if (!d) return [];
    const words = this.find.value().trim().toLowerCase().split(/\s+/).filter(Boolean);
    const near = x => x.space?.id && x.space.id === d.space?.id ? 0 : x.machine === d.machine ? 1 : 2;
    return [...this.snapshotDesks.desks.values()]
      .filter(x => x.id !== d.id && x.program?.agent && x.state !== "terminal")
      .filter(x => matches(x, words))
      .sort((a, b) => near(a) - near(b) || (b.since ?? 0) - (a.since ?? 0))
      .slice(0, 6);
  }

  // What `/` finds: names starting with the first word first, then the most recently changed.
  matches() {
    const words = this.search.value().trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    const first = d => d.label.toLowerCase().startsWith(words[0]) ? 0 : 1;
    return [...(this.snapshotDesks?.desks.values() ?? [])].filter(d => matches(d, words, true))
      .sort((a, b) => first(a) - first(b) || (b.since ?? 0) - (a.since ?? 0)).slice(0, 8);
  }

  openFind(cx) {
    this.searching = true;
    this.hit = 0;
    this.search.focus();
    cx.notify();
  }

  // Closes the search, opening the agent picked in it, if any.
  found(d, cx) {
    this.searching = false;
    this.search.set_value("");
    this.search.blur();
    this.focus.focus();
    if (d) this.select(d, cx, true); else cx.notify();
  }

  // The arrow keys: up and down walk the agents on screen in reading order, left and right jump machines.
  move(key, cx) {
    const groups = this.order ?? [], flat = groups.flat();
    if (!flat.length) return;
    const at = flat.findIndex(x => x.id === this.selected);
    let next;
    if (at < 0) next = flat[0];
    else if (key === "down" || key === "up") next = flat[(at + (key === "down" ? 1 : flat.length - 1)) % flat.length];
    else {
      const g = groups.findIndex(list => list.some(x => x.id === this.selected));
      next = groups[(g + (key === "right" ? 1 : groups.length - 1)) % groups.length][0];
    }
    this.select(next, cx, true);
  }

  step(by, cx) {
    const q = this.queue();
    if (!q.length) return;
    const i = q.findIndex(x => x.id === this.selected);
    this.select(q[i < 0 ? 0 : (i + by + q.length) % q.length], cx, true);
  }

  // Presses a numbered choice on the agent's screen, then reads it again.
  async choose(d, n, cx) {
    this.note = { text: "Pressed " + n, ink: null };
    cx.notify();
    // A menu without numbers moves its cursor there first.
    const keys = this.screen?.id === d.id && this.screen.options.find(o => o.n === n)?.keys;
    const r = await hc(["keys", d.id, ...(keys ?? [n])]).catch(() => ({ code: 1 }));
    if (r.code !== 0) this.note = { text: "Could not press " + n, ink: CLASH };
    cx.timer.after(800, cx => this.read(d.id, cx));
    cx.notify();
  }

  // Sends the draft: to this agent, to each of its sub-agents, or as a new sub-agent's task.
  async submit(cx) {
    const d = this.snapshotDesks?.desks.get(this.selected), note = this.input.value().trim();
    if (!d || this.sending) return;
    const target = this.mode === "forward" && this.snapshotDesks.desks.get(this.forwardTo);
    const said = this.screen?.id === d.id ? this.screen.message.map(l => l.trim()).join("\n") : "";
    const text = this.mode !== "forward" ? note
      : [note, this.include && said ? "Forwarded from " + d.label + " (" + d.id + "):\n" + said : ""].filter(Boolean).join("\n\n");
    if (!text || (this.mode === "forward" && !target)) return;
    // Its question takes your own words through its "Type something" choice: pick it, then type.
    const own = this.mode === "one" && this.screen?.id === d.id && this.screen.extras.find(x => x.kind === "type");
    const kids = this.kids ?? [], machine = machineOf(d.id);
    const calls = this.mode === "new"
      ? [["run", "--bg", ...(machine ? ["--on", machine] : []), ...(d.cwd ? ["--cwd", d.cwd] : []), "--parent", d.id.slice(d.id.indexOf("/") + 1), this.template, text]]
      : (this.mode === "all" ? kids : this.mode === "parent" ? [this.snapshotDesks.desks.get(d.parent)].filter(Boolean)
        : this.mode === "forward" ? [target] : [d]).map(k => ["send", ...(own ? ["--force"] : []), k.id, text]);
    // On one core, the recipient records the handoff so Overview shows it arriving from the open agent.
    if (target && machineOf(target.id) === machineOf(d.id)) calls.push(["label", target.id, "shepherd.handoff=" + JSON.stringify(
      { from: d.id.slice(d.id.indexOf("/") + 1), title: (note.split("\n")[0] || "Forwarded from " + d.label).slice(0, 120), at: Date.now() })]);
    this.sending = true;
    this.note = { text: "Sending…", ink: null };
    cx.notify();
    const failed = [];
    if (own) await hc(["keys", d.id, own.n]).catch(() => null);
    for (const args of calls) {
      const r = await hc(args).catch(e => ({ code: 1, stderr: String(e.message ?? e) }));
      if (r.code !== 0) failed.push((r.stderr || r.stdout || "failed").trim().split("\n")[0]);
    }
    this.sending = false;
    if (failed.length) this.note = { text: failed[0], ink: CLASH };
    else {
      const sent = calls.filter(c => c[0] === "send").length;
      this.note = { text: this.mode === "new" ? "Started a " + this.template + " sub-agent"
        : this.mode === "forward" ? "Forwarded to " + target.label : "Sent to " + sent + (sent > 1 ? " agents" : " agent"), ink: null };
      this.input.set_value("");
      // Answered one that waited on you: go on to the next, or back to the overview when none is left.
      const next = this.queue().find(x => x.id !== d.id);
      if (waiting(d) && this.mode === "one") return this.select(next ?? null, cx);
      cx.timer.after(800, cx => this.read(d.id, cx));
    }
    cx.notify();
  }

  go(d, close) {
    close();
    run(d.pane ? "pane.focus" : "agent.focus", { terminal: d.id });
  }

  keys(e, cx, close) {
    if (e.key === "escape") {
      cx.stop_propagation();
      if (this.help) { this.help = false; cx.notify(); }
      else if (this.searching) this.found(null, cx);
      else if (this.menu) { this.menu = null; cx.notify(); } else if (this.selected) this.select(null, cx);
      else if (this.account) { this.account = null; cx.notify(); } else close();
      return;
    }
    if (this.searching && (e.key === "down" || e.key === "up")) {
      const n = this.matches().length;
      if (n) this.hit = ((this.hit ?? 0) + (e.key === "down" ? 1 : n - 1)) % n;
      cx.stop_propagation();
      return cx.notify();
    }
    // The open right-click menu: up and down pick an item, Enter does it.
    if (this.menu && !this.typing && ["up", "down", "enter"].includes(e.key)) {
      const n = this.menuItems?.length ?? 0;
      if (e.key === "enter") this.menuItems?.[this.menuAt]?.(cx);
      else if (n) this.menuAt = ((this.menuAt ?? -1) + (e.key === "down" ? 1 : n - (this.menuAt < 0 ? 0 : 1))) % n;
      cx.stop_propagation();
      return cx.notify();
    }
    if (this.typing) return;
    const d = this.snapshotDesks?.desks.get(this.selected);
    if (e.key_char === "/") this.openFind(cx);
    else if (e.key_char === "?") { this.help = !this.help; cx.notify(); }
    else if (["up", "down", "left", "right"].includes(e.key)) this.move(e.key, cx);
    // The selected agent's right-click menu, from the keyboard; it opens on its row, so only one on screen.
    else if (d && (e.key === "m" || (e.key === "f10" && e.modifiers?.shift)) && this.order?.flat().includes(d)) {
      const zoom = Number(settings().zoom) || 1;
      this.openMenu({ key: "row-" + d.id, d, space: d.space, machine: d.machine, cwd: d.cwd },
        { local_position: { x: 48 * zoom, y: 30 * zoom } }, cx, 0);
    }
    else if (e.key === "enter" && d?.program?.agent && d.state !== "terminal") { this.input.focus(); cx.notify(); }
    else if (e.key === "n") this.step(0, cx);
    else if (e.key === "j" && d) this.step(1, cx);
    else if (e.key === "k" && d) this.step(-1, cx);
    else if (/^[1-9]$/.test(e.key) && d && this.screen?.id === d.id && [...this.screen.options, ...this.screen.extras].some(o => o.n === e.key)) this.choose(d, e.key, cx);
    else return;
    cx.stop_propagation();
  }

  // Who to forward to, and whether its last screen goes along.
  picker(d, t, scr) {
    const list = this.candidates();
    return v_flex().gap(6)
      .child(Textarea.new(this.find).w_full().px(8).py(5).rounded(8).bg(t.surface).border_1().border_color(t.border).text_size(12))
      .child(v_flex().gap(1).children(list.length ? list.map(x => {
        const on = this.forwardTo === x.id;
        return h_flex().id("fwd-" + x.id).h(30).px(8).gap(8).items_center().rounded(6).cursor_pointer().text_size(12)
          .bg(on ? t.foreground + "1f" : "#00000000").when(!on, el => el.hover(s => s.bg(t.hover)))
          .on_click((_e, cx) => { cx.stop_propagation(); this.forwardTo = on ? null : x.id; cx.notify(); })
          .child(character(x, 16, Date.now(), false))
          .child(div().flex_none().max_w(180).truncate().font_semibold().text_color(t.foreground).child(x.label))
          .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.muted)
            .child([x.machine, x.space?.name].filter(Boolean).join(" › ")))
          .when(on, el => el.child(div().text_color(t.foreground).child("✓")));
      }) : [div().px(8).text_size(11).text_color(t.muted).child("No agent matches")]))
      .child(h_flex().id("fwd-include").gap(8).items_center().cursor_pointer().text_size(11).text_color(t.muted)
        .on_click((_e, cx) => { cx.stop_propagation(); this.include = !this.include; cx.notify(); })
        .child(div().size(14).rounded(4).border_1().border_color(this.include ? t.foreground : t.border)
          .bg(this.include ? t.foreground : "#00000000").flex().items_center().justify_center()
          .text_size(10).text_color(INK).child(this.include ? "✓" : ""))
        .child("Include its last screen (" + (scr?.message.length ?? 0) + " lines)"));
  }

  // A right-click menu where it was pressed: an agent's or a space's. Agents load from its machine.
  async openMenu(target, e, cx, from = -1) {
    // Event positions are window px; the layout's are the script's, scaled by the zoom.
    const zoom = Number(settings().zoom) || 1, local = e.local_position ?? { x: 0, y: 0 }, at = { x: local.x / zoom, y: local.y / zoom }, machine = target.machine === "This computer" ? null : target.machine;
    this.menu = { ...target, machine, x: at.x, y: at.y, ending: false, edit: null };
    this.menuAt = from; // The item the keyboard is on: none for a click, the first from the keyboard.
    this.menuItems = [];
    if (target.newSpace) { this.field.set_value(this.folderOn?.get(machine) ?? ""); this.field.focus(); }
    cx.notify();
    this.agentsOn ??= new Map();
    if (this.agentsOn.has(machine)) return;
    this.agentsOn.set(machine, shared("new-menu.agents")?.[machine ?? ""] ?? []);
    try { this.agentsOn.set(machine, await knownAgents({ on: machine })); cx.notify(); } catch { /* Keeps the remembered list. */ }
  }

  // Renames the space or tab the menu is editing; empty goes back to the default name.
  saveName(cx) {
    const m = this.menu;
    if (!m?.edit) return;
    run(m.edit.kind === "space" ? "space.rename" : "tab.rename", { id: m.edit.id, name: this.field.value().trim() });
    this.menu = null;
    cx.notify();
  }

  // Folders this machine's agents work in, most recent first, matching what is typed.
  folders(machine, typed) {
    const site = machine ?? "This computer", seen = new Set();
    return [...(this.snapshotDesks?.desks.values() ?? [])].filter(d => d.machine === site && d.cwd)
      .sort((a, b) => (b.since ?? 0) - (a.since ?? 0)).map(d => d.cwd)
      .filter(f => !seen.has(f) && seen.add(f) && f.toLowerCase().includes(typed.toLowerCase())).slice(0, 6);
  }

  // Open, go to or peek at the agent; start a terminal or an agent in its space; end it.
  menuView(t, close) {
    const m = this.menu, d = m.d, done = cx => { this.menu = null; cx.notify(); }, acts = this.menuItems = [];
    const item = (id, text, act, o = {}) => h_flex().id("menu-" + id).h(30).px(9).gap(10).items_center().rounded(7)
      .cursor_pointer().text_color(o.ink ?? t.foreground).when(Boolean(o.fill), el => el.bg(o.fill)).hover(s => s.bg(o.fill ?? t.hover))
      .when(acts.push(act) - 1 === this.menuAt, el => el.bg(o.fill ?? t.hover))
      .on_click((_e, cx) => { cx.stop_propagation(); act(cx); })
      .child(div().w(14).flex().justify_center().child(o.icon ?? "")).child(div().flex_1().truncate().child(text));
    const line = () => div().h(1).mx(4).my(4).bg(t.border);
    const start = args => cx => { done(cx); run("tab.new", { space: m.space.id, ...(m.cwd ? { folder: m.cwd } : {}), focus: false, ...args }); };
    const installed = (this.agentsOn?.get(m.machine) ?? []).filter(a => a.installed);
    const kids = d ? [...this.snapshotDesks.desks.values()].some(x => x.parent === d.id) : false;
    const field = (title, hint) => v_flex().gap(6).p(4)
      .child(div().text_size(11).text_color(t.muted).child(title))
      .child(Input.new(this.field).w_full().px(8).py(4).rounded(7).bg(t.surface).border_1().border_color(t.border).text_size(12.5))
      .child(div().text_size(11).text_color(t.muted).child(hint));
    if (m.edit) return v_flex().id("ctx-menu").w(280).p(5).rounded(10).bg(t.popover).border_1().border_color(t.border).shadow_md()
      .text_size(12.5).on_mouse_down_out((_e, cx) => done(cx))
      .child(field(m.edit.kind === "space" ? "Rename space" : "Rename tab", "Enter saves · empty uses the default name"));
    const rename = (kind, id, name) => cx => { m.edit = { kind, id }; this.field.set_value(name ?? ""); this.field.focus(); cx.notify(); };
    const list = v_flex().id("ctx-menu").w(m.newSpace ? 320 : 240).p(5).rounded(10).bg(t.popover).border_1().border_color(t.border).shadow_md()
      .text_size(12.5).on_mouse_down_out((_e, cx) => done(cx));
    if (d) list
      .child(item("open", "Open", cx => { this.menu = null; this.select(d, cx); }))
      .child(d.pane ? item("go", "Go to terminal", () => { this.menu = null; this.go(d, close); })
        : item("keep", "Open in tab", () => { this.menu = null; close(); run("terminal.keep", { terminal: d.id }); }))
      .child(item("peek", "Peek", () => { this.menu = null; close(); run("terminal.peek", { terminal: d.id }); }));
    // A new space starts in the typed folder ("" or ~: the machine's home), with a terminal or an agent.
    const typed = this.field.value().trim(), folder = typed && typed !== "~" ? { folder: typed } : {};
    const open = argv => cx => {
      done(cx);
      (this.folderOn ??= new Map()).set(m.machine, typed);
      run("space.new", { machine: m.machine ?? "", ...folder, ...(argv ? { argv } : {}), focus: false });
    };
    if (m.newSpace) list
      .child(field("New space on " + m.name + " · folder", "Empty starts in its home folder"))
      .children(this.folders(m.machine, typed === "~" ? "" : typed).filter(f => f !== typed).map(f => h_flex().id("dir-" + f).h(26).px(9)
        .items_center().rounded(6).cursor_pointer().hover(s => s.bg(t.hover)).text_size(11.5).text_color(t.muted)
        .on_click((_e, cx) => { cx.stop_propagation(); this.field.set_value(f); this.field.focus(); cx.notify(); })
        .child(div().truncate().child(f))))
      .child(line())
      .child(div().px(9).pt(2).pb(3).text_size(11).text_color(t.muted).child("Start with"))
      .child(item("space-term", "Terminal", open(null), { icon: svg("icons/shell.svg").size(14) }))
      .children(installed.map(a => item("space-" + a.key, a.name, open(a.run),
        { icon: a.tint ? svg(a.icon).size(14).text_color(t.foreground) : image(a.icon).size(14) })))
      .when(!installed.length, el => el.child(div().px(9).py(5).text_size(11).text_color(t.muted).child("Checking installed agents…")));
    if (m.space?.id) list
      .when(Boolean(d), el => el.child(line()))
      .child(div().px(9).pt(4).pb(3).truncate().text_size(11).text_color(t.muted).child("New in " + m.space.name))
      .child(item("term", "Terminal", start({}), { icon: svg("icons/shell.svg").size(14) }))
      .children(installed.map(a => item("agent-" + a.key, a.name, start({ argv: a.run }),
        { icon: a.tint ? svg(a.icon).size(14).text_color(t.foreground) : image(a.icon).size(14) })))
      .when(!installed.length, el => el.child(div().px(9).py(5).text_size(11).text_color(t.muted).child("Checking installed agents…")));
    if (m.space?.id && !d) list
      .child(line())
      .child(item("space-rename", "Rename space…", rename("space", m.space.id, m.space.name)))
      .child(m.ending
        ? item("space-kill", "Confirm close space", cx => { done(cx); run("space.close", { id: m.space.id, confirmed: true }); },
          { ink: INK, fill: CLASH })
        : item("space-close", "Close space", cx => { m.ending = true; cx.notify(); }, { ink: CLASH }));
    if (d) list
      .child(line())
      .when(Boolean(d.tab?.id), el => el.child(item("tab-rename", "Rename tab…", rename("tab", d.tab.id, d.tab.name))))
      .when(Boolean(d.program?.agent) && d.state === "working",
        el => el.child(item("int", "Interrupt", cx => { done(cx); hc(["interrupt", d.id]); })))
      .child(m.ending
        ? item("kill", "Confirm " + (kids ? "end tree" : d.program?.agent ? "end" : "close"), cx => { done(cx); run("terminal.kill", { terminal: d.id }); },
          { ink: INK, fill: CLASH })
        : item("end", kids ? "End tree" : d.program?.agent ? "End" : "Close", cx => { m.ending = true; cx.notify(); }, { ink: CLASH }));
    return list;
  }

  // Its state on the left; its git, then its place in the waiting queue on the right; the edge shows the checkout.
  strip(d, q, at, t, o, mono) {
    const g = this.git?.id === d.id && this.git.repo ? this.git : null, clash = o.m.clash.has(d.id), pr = d.pr;
    const edge = clash ? CLASH : null;
    const nav = (id, text, tip, act) => div().id(id).h(22).min_w(22).px(6).rounded(6).flex().items_center().justify_center()
      .cursor_pointer().bg(t.raised).text_color(t.foreground).hover(s => s.bg(t.hover)).tooltip(tip)
      .on_click((_e, cx) => { cx.stop_propagation(); act(cx); }).child(text);
    // A review asking for changes waits on a decision; other PR states are just facts.
    const prInk = pr && (pr.state === "changes_requested" ? signal("blocked") : pr.state === "draft" ? t.muted : t.foreground);
    // Out of quota and other errors are not questions: they read as such, in red.
    const limit = this.screen?.id === d.id && this.screen.limit, failed = limit || d.state === "error";
    const state = limit ? "Out of quota" : d.state === "error" ? "Error" : waiting(d) ? "Waiting on you" : words[d.state] ?? d.state;
    return h_flex().relative().px(16).h(34).gap(8).items_center().border_b_1().border_color(t.border).text_size(11.5).text_color(t.muted)
      .when(Boolean(edge), el => el.child(div().absolute().left(0).top(0).w(3).h(34).bg(edge)))
      .child(div().flex_none().font_semibold().text_color(failed ? CLASH : waiting(d) || d.state === "working" ? signal(d.state) : t.muted)
        .child(state + (Number.isFinite(d.since) ? " · " + elapsed(d.since) : "")))
      .child(div().flex_1())
      .when(Boolean(g), el => el
        .child(div().id("ov-branch").min_w(0).truncate().font_family(mono).text_color(t.foreground)
          .tooltip([d.cwd, g.upstream ? "Tracks " + g.upstream : "Not pushed yet"].join("\n")).child("⑂ " + (g.head ?? "?")))
        .when(g.ahead > 0, el => el.child(div().flex_none().font_family(mono).text_color(t.foreground).child("↑" + g.ahead)))
        .when(g.behind > 0, el => el.child(div().flex_none().font_family(mono).text_color(t.foreground).child("↓" + g.behind)))
        .when(!g.upstream, el => el.child(div().flex_none().text_color(t.muted).child("not pushed")))
        .child(div().id("ov-files").flex_none().text_color(g.changed ? t.foreground : t.muted)
          .when(g.changed > 0, el => el.cursor_pointer().hover(s => s.underline()).tooltip(this.showFiles ? "Hide the files" : "Show the files")
            .on_click((_e, cx) => { cx.stop_propagation(); this.showFiles = !this.showFiles; cx.notify(); }))
          .child(g.changed ? g.changed + " changed " + (this.showFiles ? "▴" : "▾") : "clean")))
      .when(clash, el => el.child(div().flex_none().text_color(CLASH).child("shared checkout")))
      .when(Boolean(pr?.n), el => el.child(div().id("ov-pr").flex_none().cursor_pointer().text_color(prInk)
        .tooltip((pr.kind === "mr" ? "Merge request" : "Pull request") + " #" + pr.n + (PR_STATE[pr.state] ? " · " + PR_STATE[pr.state] : ""))
        .on_click((_e, cx) => { cx.stop_propagation(); openURL(pr.url); })
        .child((pr.kind === "mr" ? "!" : "#") + pr.n + " ↗")))
      .when(at >= 0 && q.length > 1, el => el.child(h_flex().flex_none().ml(4).gap(4).items_center()
        .child(nav("ov-prev", "‹", "Previous waiting (K)", cx => this.step(-1, cx)))
        .child(div().child((at + 1) + " of " + q.length))
        .child(nav("ov-next", "›", "Next waiting (J)", cx => this.step(1, cx)))))
      .when(at < 0 && q.length > 0, el => el.child(nav("ov-first", "Next waiting ›", "The one that has waited longest (N)", cx => this.step(0, cx))));
  }

  // Which template a new sub-agent starts from: a dropdown, since a machine can have many.
  templateMenu(templates, t) {
    const now = templates.find(x => x.name === this.template);
    const box = h_flex().id("tpl-box").h(30).px(9).gap(8).items_center().rounded(8).cursor_pointer().bg(t.surface)
      .border_1().border_color(this.choosing ? t.foreground : t.border).hover(s => s.bg(t.hover))
      .child(div().flex_none().text_size(12).font_semibold().child(now?.name ?? "Template"))
      .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.muted).child(now?.about ?? ""))
      .child(div().text_size(11).text_color(t.muted).child("▾"));
    return Popover.new("tpl").open(Boolean(this.choosing)).on_open_change((open, cx) => { this.choosing = open; cx.notify(); })
      .trigger(box)
      .content(v_flex().id("tpl-list").mt(4).w(420).max_h(280).overflow_y_scroll().p(4).rounded(8).border_1().border_color(t.border)
        .bg(t.popover).shadow_md().children(templates.map(x => h_flex().id("tpl-" + x.name).px(8).py(6).gap(8).items_center()
          .rounded(6).cursor_pointer().hover(s => s.bg(t.hover))
          .on_click((_e, cx) => { cx.stop_propagation(); this.template = x.name; this.choosing = false; cx.notify(); })
          .child(v_flex().flex_1().min_w(0)
            .child(div().text_size(12).font_semibold().child(x.name))
            .child(div().truncate().text_size(11).text_color(t.muted).child(x.about)))
          .child(div().w(12).text_size(12).text_color(t.foreground).child(x.name === this.template ? "✓" : "")))));
  }

  // The open agent beside the overview: what it said and asks, a reply box, and what to do with it.
  drawer(d, kids, close, t, o) {
    this.kids = kids.map(x => x.d);
    const agent = d.program?.agent && d.state !== "terminal", templates = this.templates.get(machineOf(d.id)) ?? [];
    const parent = this.snapshotDesks?.desks.get(d.parent), q = this.queue(), at = q.findIndex(x => x.id === d.id);
    if (!templates.some(x => x.name === this.template)) this.template = templates[0]?.name;
    const modes = [["one", "This agent"], ...(parent ? [["parent", "Parent"]] : []),
      ...(kids.length ? [["all", "Sub-agents (" + kids.length + ")"]] : []), ...(templates.length ? [["new", "New sub-agent"]] : []),
      ["forward", "Forward…"]];
    if (!modes.some(([id]) => id === this.mode)) this.mode = "one";
    const label = text => div().text_size(11).text_color(t.muted).child(text);
    const mono = settings().font_family, scr = this.screen?.id === d.id ? this.screen : null;
    const left = Number.isFinite(d.ctx) ? 100 - d.ctx : null;
    const pick = (id, text) => div().id("mode-" + id).flex_1().h(26).px(6).rounded(6).flex().items_center().justify_center()
      .text_size(11).font_semibold().cursor_pointer().truncate()
      .bg(this.mode === id ? t.foreground : "#00000000").text_color(this.mode === id ? t.background : t.muted)
      .on_click((_e, cx) => { cx.stop_propagation(); this.mode = id; this.note = null; cx.notify(); }).child(text);
    const next = waiting(d) && this.mode === "one" && q.some(x => x.id !== d.id);
    const fwd = this.mode === "forward" && this.snapshotDesks.desks.get(this.forwardTo);
    const end = this.ending === d.id
      ? button("ov-kill", "Confirm end", () => { this.ending = null; run("terminal.kill", { terminal: d.id }); }, t)
        .bg(CLASH).text_color(INK).font_semibold()
      : button("ov-end", kids.length ? "End tree" : "End", (_e, cx) => { this.ending = d.id; cx.notify(); }, t).text_color(CLASH);
    // Sub-agents hang from a line; an envelope runs down it while a handoff lands.
    // Whether a later row sits at `level` before the tree climbs above it: that level's line goes on.
    const more = (i, level) => { for (const x of kids.slice(i + 1)) { if (x.depth === level) return true; if (x.depth < level) return false; } return false; };
    const rail = x => div().absolute().left(x).top(0).w(2).h(32).bg(t.border);
    const tree = v_flex().children(kids.map(({ d: k, depth }, i) => {
      const x = (depth - 1) * 20 + 9, trip = this.trips.get(k.id), last = !more(i, depth);
      const rails = Array.from({ length: depth - 1 }, (_, l) => l + 1).filter(l => more(i, l)).map(l => rail((l - 1) * 20 + 9));
      return h_flex().id("kid-" + k.id).relative().h(32).pl(x + 17).gap(8).items_center().text_size(12).rounded(6)
        .cursor_pointer().hover(s => s.bg(t.hover)).on_click((_e, cx) => { cx.stop_propagation(); this.select(k, cx); })
        .children(rails)
        .child(last ? div().absolute().left(x).top(0).w(12).h(17).border_l_2().border_b_2().rounded_bl(6).border_color(t.border)
          : rail(x))
        .when(!last, el => el.child(div().absolute().left(x).top(15).w(12).h(2).bg(t.border)))
        .when(Boolean(trip), el => el
          .child(div().absolute().left(x + 15).top(5).size(22).rounded(6).border_2().border_color(HANDOFF)
            .loop("opacity", { from: 0, to: 1, period: 700 }))
          .child(div().absolute().top(9).px(2).rounded(3).bg(HANDOFF).text_color(INK).text_size(8).font_bold().child("✉")
            .loop("left", { from: x - 6, to: x + 10, period: 900 })))
        .child(character(k, 18, Date.now()))
        .child(div().flex_none().font_semibold().child(k.label))
        .child(div().flex_1().min_w(0).truncate().text_color(trip ? HANDOFF : k.state === "working" ? signal("working") : t.muted)
          .child(trip ? "✉ " + trip.title : k.activity || k.state + (Number.isFinite(k.since) ? " · " + elapsed(k.since) : "")));
    }));
    // Out of quota: when it can go on, its account's windows, and a way to hand its work on.
    const acct = accountOf(accounts(), d.id), mine = acct, lim = scr?.limit;
    const out = lim ? v_flex().p(12).gap(8).rounded(10).bg(CLASH + "14").border_1().border_color(CLASH + "55")
      .child(div().text_size(13).font_semibold().text_color(CLASH).child("It ran out of quota"))
      .child(div().text_size(12).line_height(1.5).text_color(t.foreground)
        .child(lim.until ? "It can work again at " + lim.until + "." : lim.text))
      .when(Boolean(acct), el => el.child(accountLine(acct, t, Date.now())))
      .child(h_flex().gap(8).items_center()
        .child(div().flex_1().text_size(11.5).text_color(t.muted).child("Wait for it, or hand its work to an agent on another account."))
        .child(button("ov-out-fwd", "Forward…", (_e, cx) => { this.mode = "forward"; this.note = null; cx.notify(); }, t))) : null;
    // Its changed files, opened from the strip, as a tree: folders with how much changed under them
    // (click folds them), files with their lines; a file opens in a preview over Overview.
    const g = this.git?.id === d.id && this.git.repo ? this.git : null;
    const LETTER = { new: "?", added: "A", deleted: "D", renamed: "R", conflict: "U" };
    const rows = this.showFiles && g?.files.length ? changeRows(g.files, this.foldedDirs) : [];
    const lines = (add, del) => h_flex().flex_none().gap(6).text_color(t.muted)
      .when(add > 0, el => el.child("+" + add)).when(del > 0, el => el.child("−" + del));
    const files = rows.length ? v_flex().gap(6)
      .child(label("Changed files"))
      .child(v_flex().py(4).rounded(10).bg(t.surface).border_1().border_color(t.border).text_size(11.5).font_family(mono)
        .children(rows.slice(0, 200).map(f => h_flex().id("file-" + f.path).px(10).pl(10 + f.depth * 14).h(22).gap(8).items_center()
          .cursor_pointer().hover(s => s.bg(t.hover))
          .when(f.dir, el => el.tooltip(f.count + " changed under " + f.path).on_click((_e, cx) => { cx.stop_propagation();
            this.foldedDirs.has(f.path) ? this.foldedDirs.delete(f.path) : this.foldedDirs.add(f.path); cx.notify(); })
            .child(div().w(10).flex_none().text_color(t.muted).child(f.open ? "▾" : "▸"))
            .child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(f.name + "/"))
            .child(div().flex_none().text_color(t.muted).child(String(f.count)))
            .child(lines(f.add, f.del)))
          .when(!f.dir, el => el.tooltip(f.path + " · " + f.mark + (f.mark === "deleted" || f.path.endsWith("/") ? "" : "\nClick to preview"))
            .on_click((_e, cx) => { cx.stop_propagation(); if (f.mark !== "deleted" && !f.path.endsWith("/")) this.preview(g, f, d); })
            .child(div().w(10).flex_none().text_color(f.mark === "deleted" || f.mark === "conflict" ? CLASH : t.muted).child(LETTER[f.mark] ?? "M"))
            .child(div().flex_1().min_w(0).truncate().text_color(f.mark === "deleted" ? t.muted : t.foreground).when(f.mark === "deleted", el => el.line_through()).child(f.name))
            .child(lines(f.add, f.del)))))
        .when(rows.length > 200, el => el.child(div().px(10).h(22).text_color(t.muted).child("and " + (rows.length - 200) + " more rows")))) : null;
    const said = v_flex().gap(6)
      .child(label("Last message"))
      .child(v_flex().px(12).py(10).gap(8).rounded(10).bg(t.surface).border_1().border_color(t.border).text_size(12.5).line_height(1.55).text_color(t.foreground)
        .children(scr ? (scr.message.length ? paragraphs(scr.message).map(p => div().child(p)) : [div().text_color(t.muted).child("Nothing on screen")])
          : [0.9, 0.75, 0.55].map(w => div().h(10).my(3).w(Math.round(w * 100) + "%").rounded(4).bg(t.raised)
            .loop("opacity", { from: 0.4, to: 1, period: 1200 }))));
    // Its choices as rows that read on their own; "Type something" is the reply box, "Chat about this" a link.
    const amber = signal("blocked"), chat = scr?.extras.find(x => x.kind === "chat"), own = scr?.extras.find(x => x.kind === "type");
    const asks = scr?.options.length ? v_flex().gap(6)
      .child(h_flex().gap(8).items_center().child(label("It asks"))
        .when(scr.tabs.length > 1, el => el.child(div().flex_1()).child(h_flex().gap(4).items_center().text_size(11)
          .children(scr.tabs.flatMap((x, i) => [...(i ? [div().text_color(t.muted).child("›")] : []),
            div().text_color(x.done ? t.foreground : i === scr.tabs.findIndex(y => !y.done) ? amber : t.muted)
              .child((x.done ? "✓ " : "") + x.name)])))))
      .child(v_flex().p(12).gap(10).rounded(10).bg(amber + "14").border_1().border_color(amber + "55")
        .child(div().text_size(13).font_semibold().line_height(1.5).text_color(amber).child(scr.question ?? "It asks"))
        .child(v_flex().gap(4).children(scr.options.map(op => h_flex().id("opt-" + op.n).px(10).py(8).gap(10).items_start()
          .rounded(8).cursor_pointer().bg(t.raised).border_1().border_color(op.recommended ? amber + "88" : t.raised)
          .hover(s => s.bg(t.hover))
          .on_click((_e, cx) => { cx.stop_propagation(); this.choose(d, op.n, cx); })
          .child(cap(op.n, t))
          .child(v_flex().flex_1().min_w(0).gap(2)
            .child(h_flex().gap(8).items_center()
              .child(div().min_w(0).truncate().text_size(12.5).font_semibold().child(op.label))
              .when(Boolean(op.recommended), el => el.child(div().flex_none().px(6).rounded_full().bg(amber).text_color(INK)
                .text_size(10).font_semibold().child("Recommended"))))
            .when(Boolean(op.about), el => el.child(div().text_size(11.5).line_height(1.45).text_color(t.muted).child(op.about)))))))
        .when(Boolean(chat), el => el.child(h_flex().gap(6).items_center().text_size(11.5).text_color(t.muted)
          .child(div().child(own ? "None fits? Write your own below, or" : "Rather talk it over?"))
          .child(div().id("opt-chat").cursor_pointer().text_color(t.foreground).hover(s => s.underline())
            .on_click((_e, cx) => { cx.stop_propagation(); this.choose(d, chat.n, cx); this.input.focus(); })
            .child("chat about this")).child(cap(chat.n, t))))) : null;
    const composer = v_flex().gap(8)
      .child(label(scr?.options.length ? (own ? "Or answer in your own words" : "Or reply") : "Reply or delegate"))
      .child(h_flex().p(2).gap(2).rounded(8).bg(t.raised).children(modes.map(([id, text]) => pick(id, text))))
      .when(this.mode === "new", el => el.child(this.templateMenu(templates, t)))
      .when(this.mode === "forward", el => el.child(this.picker(d, t, scr)))
      .child(Textarea.new(this.input).w_full().px(8).py(6).rounded(8).bg(t.surface).border_1().border_color(t.border).text_size(12))
      .child(h_flex().gap(8).items_center()
        .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(this.note?.ink ?? t.muted)
          .child(this.note?.text ?? (this.mode === "new" ? "Runs in " + (d.cwd || "its home folder")
            : this.mode === "forward" ? (fwd ? "Your note goes first; Enter forwards" : "Pick who gets it") : "Enter sends")))
        .child(h_flex().id("ov-send").h(30).px(14).gap(8).rounded(8).items_center().cursor_pointer()
          .bg(t.foreground).text_color(t.background).text_size(12).font_semibold()
          .on_click((_e, cx) => { cx.stop_propagation(); this.submit(cx); })
          .child(this.mode === "new" ? "Start sub-agent" : this.mode === "forward" ? "Forward" : (own && this.mode === "one" ? "Answer" : "Send") + (next ? " & next" : ""))
          .child(div().opacity(0.55).child("⏎"))));
    return v_flex().w(460).flex_none().h_full().min_h(0).bg(t.background).border_l_1().border_color(t.border)
      .on_click((_e, cx) => cx.stop_propagation())
      // Who it is and where it runs on top, the name given the full width; how it runs (model,
      // context, quota) on one line under it.
      .child(v_flex().px(16).pt(14).pb(12).gap(10).border_b_1().border_color(t.border)
        .child(h_flex().gap(12).items_start()
          .child(avatar(d, o, 44, t.background))
          .child(v_flex().flex_1().min_w(0).gap(6)
            .child(div().text_size(14.5).font_semibold().line_height(1.3).child(d.label))
            .child(h_flex().gap(6).items_center().flex_wrap().text_size(11)
              .child(place(d.machine, t))
              .child(div().id("ov-id").px(5).rounded(4).bg(t.hover).font_family(mono).text_color(t.muted).cursor_pointer()
                .hover(s => s.text_color(t.foreground)).tooltip("Copy " + d.id + ", its address for hc")
                .on_click((_e, cx) => { cx.stop_propagation(); cx.write_to_clipboard(d.id); }).child(d.id.split("/").pop()))
              .when(Boolean(d.space?.name), el => el.child(div().text_color(t.muted).child("›")).child(place(d.space.name, t)))
              .when(Boolean(parent), el => el.child(div().id("ov-parent").ml(4).cursor_pointer().text_color(t.muted)
                .hover(s => s.text_color(t.foreground).underline()).tooltip("Open its parent")
                .on_click((_e, cx) => { cx.stop_propagation(); this.select(parent, cx); }).child("↖ " + parent.label)))))
          .child(button("ov-shut", "×", (_e, cx) => this.select(null, cx), t)))
        .when(left !== null || Boolean(d.model) || Boolean(mine), el => el.child(h_flex().gap(16).items_center().flex_wrap().text_size(11)
          .when(Boolean(d.model), el => el.child(div().text_color(t.muted)
            .child([d.model, [d.fast && "⚡", d.effort].filter(Boolean).join(" ")].filter(Boolean).join(" · "))))
          .when(left !== null, el => el.child(h_flex().id("ov-ctx").gap(6).items_center().tooltip(left + "% of its context left" + (d.tokens && d.size ? " · " + kilo(d.tokens) + " of " + kilo(d.size) + " tokens" : ""))
            .child(div().text_color(t.muted).child("Context")).child(fuel(left / 100, 64, 5, t.border))
            .child(div().text_color(left < 20 ? CLASH : t.foreground).child(left + "% left"))
            .when(Boolean(d.tokens && d.size), el => el.child(div().text_color(t.muted).child(kilo(d.size - d.tokens) + " free")))))
          .when(Boolean(mine), el => el.child(ownQuota(mine, t, Date.now()))))))
      .child(this.strip(d, q, at, t, o, mono))
      .child(v_flex().id("ov-drawer").flex_1().min_h(0).overflow_y_scroll().p(16).gap(14)
        .when(Boolean(files), el => el.child(files))
        .when(Boolean(out), el => el.child(out))
        .child(said)
        .when(Boolean(asks), el => el.child(asks))
        .when(kids.length > 0, el => el.child(v_flex().gap(4).child(label("Sub-agents")).child(tree))))
      // The reply box stays at the bottom, however long the screen above it scrolls.
      .when(agent, el => el.child(div().px(16).pt(12).pb(12).border_t_1().border_color(t.border).child(composer)))
      .child(h_flex().px(16).py(10).gap(6).items_center().border_t_1().border_color(t.border)
        .child(d.pane ? button("ov-go", "Go to terminal", () => this.go(d, close), t)
          : button("ov-keep", "Open in tab", () => { close(); run("terminal.keep", { terminal: d.id }); }, t))
        .child(button("ov-peek", "Peek", () => { close(); run("terminal.peek", { terminal: d.id }); }, t))
        .when(agent && d.state === "working", el => el.child(button("ov-int", "Interrupt", () => hc(["interrupt", d.id]), t)))
        .child(div().flex_1())
        .child(end));
  }

  render(cx) {
    const t = theme(), close = () => closeOverlay(props().overlay);
    const order = spaces(), snapshot = this.snapshot(order, cx);
    const root = v_flex().size_full().min_h(0).bg(t.popover).text_color(t.foreground).track_focus(this.focus)
      .on_key_down((e, cx) => this.keys(e, cx, close));
    const m = snapshot && model(snapshot, this.filter, order, shared("machines.order") ?? []);
    const quota = accounts(), drawn = this.selected && snapshot?.desks.has(this.selected);
    if (this.account && !quota.some(a => a.key === this.account)) this.account = null;
    const only = this.account ? new Set(quota.find(a => a.key === this.account).users ?? []) : null;
    const chip = f => {
      const on = this.filter === f.id, n = m?.counts[f.id] ?? 0;
      return div().id("filter-" + f.id).h(28).px(12).rounded_full().flex().items_center().cursor_pointer()
        .text_size(12).font_semibold().bg(on ? f.color : f.color + "26").text_color(on ? t.background : f.color)
        .when(!n && !on, el => el.opacity(0.45))
        .on_click((_e, cx) => { this.filter = on ? null : f.id; this.placed.clear(); cx.notify(); }).child(f.label + " · " + n)
        .when(f.id === "wait" && n > 0, el => el.gap(6).child(cap("N", t)));
    };
    root.child(h_flex().h(52).px(16).gap(8).flex_none().items_center()
      .child(div().text_size(15).font_semibold().child("Overview"))
      .child(div().w(1).h(18).mx(4).bg(t.border))
      .when(this.searching, el => el.child(this.finder(t)))
      .when(!this.searching, el => el.children(m ? FILTERS.map(chip) : [])
        .child(h_flex().id("ov-find").h(28).px(10).gap(6).rounded_full().items_center().cursor_pointer().bg(t.raised)
          .text_size(12).text_color(t.muted).hover(s => s.bg(t.hover)).tooltip("Find an agent")
          .on_click((_e, cx) => { cx.stop_propagation(); this.openFind(cx); }).child("Find").child(cap("/", t)))
        .child(div().id("ov-help").cursor_pointer().tooltip("Keyboard shortcuts (?)")
          .on_click((_e, cx) => { cx.stop_propagation(); this.help = !this.help; cx.notify(); }).child(cap("?", t))))
      .child(div().flex_1())
      .child(quotaPill({ t }, quota, (key, cx) => { if (drawn) this.select(null, cx); this.account = key; cx.notify(); }) ?? div())
      .child(div().text_size(12).text_color(t.muted).child(m ? m.total + " terminals" : ""))
      .child(button("ov-close", "Close", close, t)));
    if (!snapshot) return root.child(div().p(16).text_color(t.muted).child("Loading…"));
    this.arrivals(snapshot.desks, cx);
    if (this.selected && !snapshot.desks.has(this.selected)) this.selected = null;
    const offline = machines().filter(x => x.layout !== "ready");
    const o = { m, t, W: this.width, now: Date.now(), selected: this.selected, filter: this.filter, offline,
      trips: this.trips, quietOpen: this.quietOpen, placed: this.placed, sizes: this.sizes, account: this.account, only,
      measured: (key, h, cx) => {
        const v = h / (Number(settings().zoom) || 1);
        if (Math.abs((this.sizes.get(key) ?? -1) - v) < 0.5) return;
        this.sizes.set(key, v);
        if (this.reveal) cx.notify();
      },
      pickAccount: (key, cx) => { this.account = key; cx.notify(); },
      spent: d => spent(accountOf(quota, d.id), Date.now()),
      select: (d, cx) => this.select(d, cx),
      openMenu: (target, e, cx) => this.openMenu(target, e, cx),
      menuFor: key => this.menu?.key === key
        ? Popup.new("ctx", div().size(1)).absolute().left(this.menu.x).top(this.menu.y).anchor("top_left").content(this.menuView(t, close))
        : null,
      toggleQuiet: (id, cx) => { if (!this.quietOpen.delete(id)) this.quietOpen.add(id); cx.notify(); } };
    const body = overviewView(o), open = this.selected && snapshot.desks.get(this.selected);
    this.order = readingOrder(o);
    // A marker over the open agent's row: the scroll area's second child, which scroll_to_item reveals.
    const box = open ? rowBox(o, open.id) : null;
    if (this.reveal) { this.reveal--; if (box) this.scroll.scroll_to_item(1); }
    const kids = open ? this.family(open, snapshot.desks) : [];
    root.child(h_flex().flex_1().min_h(0).items_stretch().child(div().id("ov-scroll").relative().flex_1().min_w(0).min_h(0).overflow_y_scroll().px(16).pb(16)
      .track_scroll(this.scroll)
      .on_click((_e, cx) => { if (this.selected) this.select(null, cx); })
      .on_size_change(({ width }, cx) => {
        const w = Math.round(width / settings().zoom) - 32;
        if (w > 0 && w !== this.width) { this.width = w; cx.notify(); }
      })
      .child(body)
      .child(box ? div().absolute().left(0).top(Math.max(0, box.top - 16)).w(1).h(box.h + 32) : div().absolute().size(0)))
      .child(div().id("ov-side").flex_none().h_full().min_h(0).overflow_hidden().w(open ? 460 : 300)
        .transition("width", { duration: 180, easing: "ease-out" })
        .child(open ? this.drawer(open, kids, close, t, o) : quotaRail(o, quota, snapshot.desks, this.awayView(snapshot.desks, o)))));
    // Drawn last, so it sits over everything.
    return this.help ? root.child(this.helpView(t)) : root;
  }

  // While you were away: every change of state between Overview's last look and this one, oldest
  // first, from workspace-agents' log; without it, each agent's last change. Click one to open it.
  awayView(desks, o) {
    if (!this.awayFrom) return null;
    const { t } = o, spentOf = o.spent;
    const log = (shared("shepherd.events") ?? []).filter(e => e.at > this.awayFrom && e.at <= this.opened && desks.has(e.id));
    const all = log.length ? log.map(e => ({ d: desks.get(e.id), s: e.s, at: e.at }))
      : [...desks.values()].map(d => ({ d, s: d.state, at: d.since })).filter(e => e.at > this.awayFrom && e.at <= this.opened);
    const last = new Map(all.map(e => [e.d.id, e]));
    // Its account being spent now explains only its latest stop.
    const what = e => e.s === "working" ? ["Started working", "working"]
      : e.s === "done" ? ["Finished", "done"]
      : (e.s === "blocked" || e.s === "error") && last.get(e.d.id) === e && spentOf(e.d) ? ["Ran out of quota", "error"]
      : e.s === "blocked" ? ["Asks you", "blocked"] : e.s === "error" ? ["Hit an error", "error"] : null;
    // Going back and forth between working and done is one row per agent until something else
    // happens to it: how many times it worked, and how it ended. Questions and errors keep a row each.
    const rows = [], open = new Map();
    for (const e of all.filter(e => what(e)).sort((a, b) => a.at - b.at)) {
      const busy = e.s === "working" || e.s === "done", row = open.get(e.d.id);
      if (busy && row) { row.end = e; row.runs += e.s === "working" ? 1 : 0; continue; }
      const next = { e, end: e, runs: e.s === "working" ? 1 : 0 };
      rows.push(next);
      open.set(e.d.id, busy ? next : null);
    }
    const events = rows.sort((a, b) => a.end.at - b.end.at).slice(-30);
    if (!events.length) return null;
    const say = r => r.runs < 2 ? what(r.end)
      : ["Worked " + r.runs + " times, " + (r.end.s === "done" ? "finished" : "working now"), r.end.s];
    const clock = ms => new Date(ms).toTimeString().slice(0, 5);
    return v_flex().gap(6).pb(10).border_b_1().border_color(t.border)
      .child(h_flex().gap(6).items_center()
        .child(div().text_size(12.5).font_semibold().child("While you were away"))
        .child(div().text_size(10.5).text_color(t.muted).child(elapsed(this.awayFrom)))
        .child(div().flex_1())
        .child(div().id("away-x").px(4).rounded(4).cursor_pointer().text_size(12).text_color(t.muted).hover(s => s.bg(t.hover))
          .tooltip("Put this list away").on_click((_e, cx) => { cx.stop_propagation(); this.awayFrom = null; cx.notify(); }).child("×")))
      .children(events.map((r, i) => {
        const [text, state] = say(r), d = r.e.d, e = r.end;
        return h_flex().id("away-" + i).gap(8).px(4).py(3).items_start().rounded(6).cursor_pointer().hover(s => s.bg(t.hover))
          .when(r.e !== e, el => el.tooltip("From " + clock(r.e.at) + " to " + clock(e.at)))
          .on_click((_e, cx) => { cx.stop_propagation(); this.select(d, cx, true); })
          .child(div().w(34).flex_none().text_size(10.5).font_family(settings().font_family).text_color(t.muted).child(clock(e.at)))
          .child(div().mt(5).size(6).flex_none().rounded_full().bg(signal(state)))
          .child(v_flex().flex_1().min_w(0)
            .child(div().truncate().text_size(11.5).font_semibold().child(d.label))
            .child(div().truncate().text_size(10.5).text_color(t.muted).child(text + (last.get(d.id) === e && d.activity ? ": " + d.activity : ""))));
      }));
  }

  // Every shortcut on one card over Overview; a click anywhere or Esc puts it away.
  helpView(t) {
    const keys = [["/", "Find an agent"], ["↑ ↓", "Walk the agents on screen"], ["← →", "Jump between machines"],
      ["Enter", "Reply to the open agent"], ["1–9", "Press one of its choices"], ["M", "Its menu (also Shift+F10)"],
      ["N", "The one waiting longest"], ["J  K", "Next or previous waiting"], ["Esc", "Close search, menu, drawer, then Overview"],
      ["?", "This list"]];
    return div().id("ov-help-card").absolute().inset_0().flex().items_center().justify_center().bg("#00000066")
      .on_click((_e, cx) => { cx.stop_propagation(); this.help = false; cx.notify(); })
      .child(v_flex().w(380).p(18).gap(10).rounded(12).bg(t.popover).border_1().border_color(t.border).shadow_md()
        .child(div().text_size(14).font_semibold().child("Keyboard"))
        .children(keys.map(([k, what]) => h_flex().gap(12).items_center().text_size(12.5)
          .child(div().w(70).flex_none().flex().justify_end().child(cap(k, t)))
          .child(div().text_color(t.foreground).child(what)))));
  }

  // The `/` search box, with what it finds under it: up and down pick one, Enter opens it.
  finder(t) {
    const found = this.matches(), typed = this.search.value().trim();
    if ((this.hit ?? 0) >= found.length) this.hit = 0;
    const list = v_flex().id("find-list").w(460).p(4).gap(1).rounded(10).bg(t.popover).border_1().border_color(t.border).shadow_md()
      .children(found.length ? found.map((x, i) => h_flex().id("find-" + x.id).h(34).px(8).gap(8).items_center().rounded(7)
        .cursor_pointer().text_size(12).bg(i === (this.hit ?? 0) ? t.hover : "#00000000").hover(s => s.bg(t.hover))
        .on_click((_e, cx) => { cx.stop_propagation(); this.found(x, cx); })
        .child(character(x, 18, Date.now()))
        .child(div().flex_none().max_w(170).truncate().font_semibold().child(x.label))
        .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.muted)
          .child([[x.machine, x.space?.name].filter(Boolean).join(" › "), x.activity].filter(Boolean).join(" · ")))
        .child(div().flex_none().text_size(11).text_color(waiting(x) || x.state === "working" ? signal(x.state) : t.muted)
          .child(words[x.state] ?? x.state)))
        : [div().px(8).py(6).text_size(11.5).text_color(t.muted).child("No agent matches")]);
    return h_flex().relative().w(460)
      .child(Input.new(this.search).w_full().px(10).py(5).rounded(8).bg(t.surface).border_1().border_color(t.foreground + "88").text_size(12.5))
      .when(Boolean(typed), el => el.child(Popup.new("find", div().size(1)).absolute().left(0).top(34).anchor("top_left").content(list)));
  }

  // Its sub-agents on any depth, with how deep each sits.
  family(d, desks, depth = 1, seen = new Set([d.id])) {
    const out = [];
    for (const k of desks.values()) if (k.parent === d.id && !seen.has(k.id)) {
      seen.add(k.id);
      out.push({ d: k, depth }, ...this.family(k, desks, depth + 1, seen));
    }
    return out;
  }
}
