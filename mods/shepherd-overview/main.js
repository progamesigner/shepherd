import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex, TextareaState, Textarea } from "gpui-base";
import { agents, closeOverlay, hc, machines, panes, props, run, settings, shared, spaces, terminals, theme, window } from "herdr";
import { delivery, inventorySteps } from "./scene.js";
import { CLASH, INK, button, character, elapsed, signal, where } from "./overview.js";
import { FILTERS, HANDOFF, model, overviewView } from "./cards.js";

const key = e => JSON.stringify([e.from, e.to, e.at, e.title]);
const words = { blocked: "Needs you", error: "Error", working: "Working", done: "Done", idle: "Idle", terminal: "Running" };
const machineOf = id => id.includes("/") ? id.slice(0, id.indexOf("/")) : null;
// With --on, the remote core names its terminals without the machine prefix.

export default class Overview extends View {
  init(_props, cx) {
    this.focus = cx.focus_handle();
    this.focus.focus();
    this.width = 900;
    this.selected = null;
    this.filter = null;
    this.quietOpen = new Set();
    this.seen = new Map();
    this.trips = new Map();
    this.opened = Date.now();
    this.mode = "one";
    this.templates = new Map();
    this.input = TextareaState.new({ placeholder: "Type a message or a task", rows: 2 });
    this.input.on("submit", (_e, cx) => this.submit(cx));
    // Waits are shown in minutes.
    cx.timer.every(60000, cx => { if (window()?.visible) cx.notify(); });
    // Loaded up front: a load started from render never settles.
    for (const name of new Set([null, ...machines().map(x => x.name)])) this.loadTemplates(name, cx);
  }

  // Templates live on each machine; a new sub-agent starts from one on its parent's machine.
  async loadTemplates(machine, cx) {
    if (this.templates.has(machine)) return;
    this.templates.set(machine, []);
    try {
      const r = await hc([...(machine ? ["exec", "--on", machine, "hc"] : []), "templates", "--json"]);
      this.templates.set(machine, JSON.parse(r.stdout).templates.map(x => x.name));
      cx.notify();
    } catch { /* None there: New sub-agent stays off. */ }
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

  // A handoff that arrives while Overview is open shows on the recipient for a few seconds.
  arrivals(desks, cx) {
    const next = new Map();
    for (const desk of desks.values()) {
      const event = delivery(desk, desks);
      if (!event) continue;
      const id = key(event);
      next.set(desk.id, id);
      if (this.ready && this.seen.get(desk.id) !== id && event.at >= this.opened) {
        this.trips.set(event.to, event);
        cx.timer.after(5000, cx => { if (this.trips.get(event.to) === event) { this.trips.delete(event.to); cx.notify(); } });
      }
    }
    this.seen = next;
    this.ready = true;
  }

  select(d, cx) {
    this.selected = d?.id ?? null;
    this.ending = null;
    this.note = null;
    this.mode = "one";
    this.input.set_value("");
    cx.notify();
  }

  // Sends the draft: to this agent, to each of its sub-agents, or as a new sub-agent's task.
  async submit(cx) {
    const d = this.snapshotDesks?.desks.get(this.selected), text = this.input.value().trim();
    if (!d || !text || this.sending) return;
    const kids = this.kids ?? [], machine = machineOf(d.id);
    const calls = this.mode === "new"
      ? [["run", "--bg", ...(machine ? ["--on", machine] : []), ...(d.cwd ? ["--cwd", d.cwd] : []), "--parent", d.id.slice(d.id.indexOf("/") + 1), this.template, text]]
      : (this.mode === "all" ? kids : [d]).map(k => ["send", k.id, text]);
    this.sending = true;
    this.note = { text: "Sending…", ink: null };
    cx.notify();
    const failed = [];
    for (const args of calls) {
      const r = await hc(args).catch(e => ({ code: 1, stderr: String(e.message ?? e) }));
      if (r.code !== 0) failed.push((r.stderr || r.stdout || "failed").trim().split("\n")[0]);
    }
    this.sending = false;
    if (failed.length) this.note = { text: failed[0], ink: CLASH };
    else {
      this.note = { text: this.mode === "new" ? "Started a " + this.template + " sub-agent" : "Sent to " + calls.length + (calls.length > 1 ? " agents" : " agent"), ink: signal("working") };
      this.input.set_value("");
    }
    cx.notify();
  }

  go(d, close) {
    close();
    run(d.pane ? "pane.focus" : "agent.focus", { terminal: d.id });
  }

  keys(e, cx, close) {
    if (e.key !== "escape") return;
    cx.stop_propagation();
    if (this.selected) this.select(null, cx); else close();
  }

  // Where it runs and what with, one labeled line each.
  facts(d, t) {
    const line = (icon, label, value, mono, tag) => h_flex().h(22).gap(10).items_center().text_size(12)
      .child(h_flex().w(84).flex_none().gap(6).items_center().text_color(t.muted)
        .child(svg("mods/shepherd-overview/icons/" + icon + ".svg").size(13)).child(label))
      .child(div().flex_1().min_w(0).truncate().when(mono, el => el.font_family(settings().font_family).text_size(11.5)).child(value))
      .when(Boolean(tag), el => el.child(div().flex_none().px(6).rounded_full().bg(tag.color + "26").text_color(tag.color)
        .text_size(10).font_semibold().child(tag.text)));
    const left = Number.isFinite(d.ctx) ? 100 - d.ctx : null;
    const home = d.cwd.replace(/^\/(home|Users)\/[^/]+(?=\/|$)/, "~").replace(/^C:\\Users\\[^\\]+/i, "~");
    return v_flex().py(6).px(10).gap(2).rounded(8).bg(t.background).border_1().border_color(t.border)
      .child(line("where", "Where", where(d) || "Hidden terminal"))
      .when(Boolean(d.cwd), el => el.child(line("folder", "Path", home, true)))
      .when(Boolean(d.branch), el => el.child(line("branch", "Branch", d.branch, true)))
      .when(Boolean(d.model), el => el.child(line("model", "Model", [d.model, d.effort].filter(Boolean).join(" · "))))
      .when(left !== null, el => el.child(line("context", "Context", d.ctx + "% used", true,
        { text: left + "% left", color: left > 50 ? signal("working") : left >= 20 ? signal("blocked") : CLASH })))
      .when(Number.isFinite(d.since), el => el.child(line("clock", "Since", (words[d.state] ?? d.state) + " for " + elapsed(d.since))));
  }

  // The open agent: its sub-agents, a box to message or delegate, and what to do with it.
  expanded(d, kids, close, t) {
    this.kids = kids.map(x => x.d);
    const agent = d.program?.agent && d.state !== "terminal", templates = this.templates.get(machineOf(d.id)) ?? [];
    if (!templates.includes(this.template)) this.template = templates[0];
    const modes = [["one", "This agent"], ...(kids.length ? [["all", "All sub-agents (" + kids.length + ")"]] : []),
      ...(templates.length ? [["new", "New sub-agent"]] : [])];
    if (!modes.some(([id]) => id === this.mode)) this.mode = "one";
    const pick = (id, label) => div().id("mode-" + id).flex_1().h(26).rounded(6).flex().items_center().justify_center()
      .text_size(11).font_semibold().cursor_pointer()
      .bg(this.mode === id ? t.foreground : "#00000000").text_color(this.mode === id ? t.background : t.muted)
      .on_click((_e, cx) => { cx.stop_propagation(); this.mode = id; this.note = null; cx.notify(); }).child(label);
    const hint = this.mode === "new" ? "Task for a new " + this.template + " sub-agent"
      : this.mode === "all" ? "Message every sub-agent" : "Message " + d.label;
    const end = this.ending === d.id
      ? button("ov-kill", "Confirm end", () => { this.ending = null; run("terminal.kill", { terminal: d.id }); }, t)
        .bg(CLASH).text_color(INK).font_semibold()
      : button("ov-end", kids.length ? "End tree" : "End", (_e, cx) => { this.ending = d.id; cx.notify(); }, t).text_color(CLASH);
    // Sub-agents hang from a line under the open agent; an envelope runs down it while a handoff lands.
    const tree = v_flex().relative().ml(-35).children(kids.map(({ d: k, depth }, i) => {
      const x = (depth - 1) * 20, trip = this.trips.get(k.id);
      return h_flex().id("kid-" + k.id).relative().h(32).pl(x + 26).gap(8).items_center().text_size(12)
        .child(div().absolute().left(x + 9).top(i ? -16 : -24).w(14).h(i ? 32 : 40).border_l_2().border_b_2().rounded_bl(6).border_color(t.border))
        .when(Boolean(trip), el => el.child(div().absolute().left(x + 4).px(2).rounded(3).bg(HANDOFF).text_color(INK)
          .text_size(8).font_bold().child("✉").loop("top", { from: -14, to: 8, period: 1100 })))
        .child(character(k, 18, Date.now()))
        .child(div().flex_none().font_semibold().child(k.label))
        .child(div().flex_1().min_w(0).truncate().text_color(trip ? HANDOFF : k.state === "working" ? signal("working") : t.muted)
          .child(trip ? "✉ " + trip.title : k.activity || k.state + (Number.isFinite(k.since) ? " · " + elapsed(k.since) : "")))
        .child(button("kid-peek-" + k.id, "Peek", () => { close(); run("terminal.peek", { terminal: k.id }); }, t));
    }));
    return v_flex().pl(54).pr(10).pb(10).gap(6).on_click((_e, cx) => cx.stop_propagation())
      .when(kids.length > 0, el => el.child(tree))
      .child(this.facts(d, t))
      .when(agent, el => el.child(v_flex().mt(4).p(10).gap(8).rounded(10).bg(t.background).border_1().border_color(t.border)
        .child(h_flex().p(2).gap(2).rounded(8).bg(t.raised).children(modes.map(([id, label]) => pick(id, label))))
        .when(this.mode === "new", el => el.child(h_flex().flex_wrap().gap(6).items_center().text_size(11).text_color(t.muted)
          .child("Template")
          .children(templates.map(name => div().id("tpl-" + name).h(24).px(10).rounded_full().border_1().cursor_pointer()
            .flex().items_center().text_size(11)
            .border_color(this.template === name ? signal("working") : t.border)
            .text_color(this.template === name ? signal("working") : t.muted)
            .on_click((_e, cx) => { cx.stop_propagation(); this.template = name; cx.notify(); }).child(name)))))
        .child(div().text_size(11).text_color(t.muted).child(hint))
        .child(Textarea.new(this.input).w_full().px(8).py(6).rounded(8).bg(t.surface).border_1().border_color(t.border).text_size(12))
        .child(h_flex().gap(8).items_center()
          .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(this.note?.ink ?? t.muted)
            .child(this.note?.text ?? (this.mode === "new" ? "Runs in " + (d.cwd || "its home folder") : "Enter sends")))
          .child(div().id("ov-send").h(30).px(14).rounded(8).flex().items_center().cursor_pointer()
            .bg(t.foreground).text_color(t.background).text_size(12).font_semibold()
            .on_click((_e, cx) => { cx.stop_propagation(); this.submit(cx); })
            .child(this.mode === "new" ? "Start sub-agent" : "Send")))))
      .child(h_flex().pt(2).gap(6)
        .child(d.pane ? button("ov-go", "Go to terminal", () => this.go(d, close), t)
          : button("ov-keep", "Open in tab", () => { close(); run("terminal.keep", { terminal: d.id }); }, t))
        .child(button("ov-peek", "Peek", () => { close(); run("terminal.peek", { terminal: d.id }); }, t))
        .when(Boolean(this.snapshotDesks?.desks.get(d.parent)), el => el.child(button("ov-parent", "Parent", (_e, cx) =>
          this.select(this.snapshotDesks.desks.get(d.parent), cx), t)))
        .child(div().flex_1())
        .child(end));
  }

  render(cx) {
    const t = theme(), close = () => closeOverlay(props().overlay);
    const order = spaces(), snapshot = this.snapshot(order, cx);
    const root = v_flex().size_full().min_h(0).bg(t.popover).text_color(t.foreground).track_focus(this.focus)
      .on_key_down((e, cx) => this.keys(e, cx, close));
    const m = snapshot && model(snapshot, this.filter, order, shared("machines.order") ?? []);
    const chip = f => {
      const on = this.filter === f.id, n = m?.counts[f.id] ?? 0;
      return div().id("filter-" + f.id).h(28).px(12).rounded_full().flex().items_center().cursor_pointer()
        .text_size(12).font_semibold().bg(on ? f.color : f.color + "26").text_color(on ? t.background : f.color)
        .when(!n && !on, el => el.opacity(0.45))
        .on_click((_e, cx) => { this.filter = on ? null : f.id; cx.notify(); }).child(f.label + " · " + n);
    };
    root.child(h_flex().h(52).px(16).gap(8).flex_none().items_center()
      .child(div().text_size(15).font_semibold().child("Overview"))
      .child(div().w(1).h(18).mx(4).bg(t.border))
      .children(m ? FILTERS.map(chip) : [])
      .child(div().flex_1())
      .child(div().text_size(12).text_color(t.muted).child(m ? m.total + " terminals" : ""))
      .child(button("ov-close", "Close", close, t)));
    if (!snapshot) return root.child(div().p(16).text_color(t.muted).child("Loading…"));
    this.arrivals(snapshot.desks, cx);
    if (this.selected && !snapshot.desks.has(this.selected)) this.selected = null;
    const offline = machines().filter(x => x.layout !== "ready");
    const body = overviewView({ m, t, W: this.width, now: Date.now(), selected: this.selected, filter: this.filter, offline,
      trips: this.trips, quietOpen: this.quietOpen,
      select: (d, cx) => this.select(d, cx),
      toggleQuiet: (id, cx) => { if (!this.quietOpen.delete(id)) this.quietOpen.add(id); cx.notify(); },
      expanded: (d, kids) => this.expanded(d, kids, close, t) });
    return root.child(div().id("ov-scroll").flex_1().min_h(0).overflow_y_scroll().px(16).pb(16)
      .on_click((_e, cx) => { if (this.selected) this.select(null, cx); })
      .on_size_change(({ width }, cx) => {
        const w = Math.round(width / settings().zoom) - 32;
        if (w > 0 && w !== this.width) { this.width = w; cx.notify(); }
      })
      .child(body));
  }
}
