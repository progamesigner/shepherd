// Live website and mobile simulator screenshot preview panel.
// Reads optional simulator host list and Android AVD from ~/.config/herdr-app/preview-hosts.json.

import { LABELS } from "../../core/protocol.js";
import { machineOf } from "../../core/platform.js";
import { View, div, image, svg } from "gpui-kit";
import { h_flex, v_flex, Input, InputState, Popover } from "gpui-base";
import { appHome, checking, exec, machines, nextCommand, panes, run, terminals, theme, window } from "herdr";
import * as fs from "fs/promises";

function parsePreviewConfig(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { simulators: [] };
  if (Array.isArray(raw.simulators)) return { simulators: raw.simulators.filter(s => typeof s === "string" && s.trim()) };
  if (raw.hosts && typeof raw.hosts === "object") return { simulators: Object.keys(raw.hosts) };
  return { simulators: Object.keys(raw).filter(k => typeof raw[k] === "string") };
}

function source(pane, raw, defaultSimTarget) {
  const host = machineOf(pane?.terminal) || "local";
  const state = { platform: "web", machine: host, target: defaultSimTarget, url: "", live: false, ready: false };
  if (!raw) return state;
  let spec = raw;
  try { spec = JSON.parse(raw); } catch {}
  if (["ios", "android"].includes(spec?.platform)) {
    state.platform = spec.platform;
    if (typeof spec.target === "string" && spec.target.trim()) state.target = spec.target.trim();
    state.ready = true;
    return state;
  }
  try {
    const url = new URL(typeof spec === "string" ? spec : spec?.url);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return state;
    const loopback = ["localhost", "127.0.0.1"].includes(url.hostname);
    if (!loopback) state.machine = "local";
    state.url = typeof spec === "string" ? spec.trim() : spec.url;
    state.ready = loopback;
  } catch {}
  return state;
}

export default class ShepherdLive extends View {
  init(_props, cx) {
    this.saved = new Map();
    this.configuredSimulators = [];
    this.url = InputState.new({ placeholder: "http://localhost:3000" });
    this.url.on("submit", (_e, cx) => this.capture("capture", cx));
    this.url.on("change", (_e, cx) => {
      if (this.url.value() === this.draft) return;
      this.draft = this.url.value();
      this.ready = false;
      this.invalidate();
      cx.notify();
    });
    this.version = 0;
    this.loadConfig(cx);
    this.follow(cx);
    if (checking()) return;
    cx.spawn(async cx => {
      for (;;) {
        const platform = await nextCommand();
        if (["ios", "android"].includes(platform)) this.select(platform, cx);
      }
    });
    cx.timer.every(500, cx => { if (window()?.visible !== false) this.follow(cx); });
    cx.timer.every(3000, cx => {
      if (this.live && !this.busy && this.platform !== "web" && window()?.visible !== false) {
        this.capture("capture", cx, true);
      }
    });
  }

  loadConfig(cx) {
    if (checking()) return;
    cx.spawn(async cx => {
      try {
        const text = await fs.readFile(`${appHome()}/preview-hosts.json`, "utf8");
        this.configuredSimulators = parsePreviewConfig(JSON.parse(text)).simulators;
        if (!this.target && this.configuredSimulators.length) this.target = this.configuredSimulators[0];
        cx.notify();
      } catch {}
    });
  }

  simulatorHosts() {
    if (this.configuredSimulators.length) return this.configuredSimulators;
    const connected = machines().filter(m => m.name && (m.layout === "ready" || m.state === "connected")).map(m => m.name);
    return ["local", ...connected];
  }

  follow(cx) {
    if (this.pinned) return;
    const pane = panes().find(p => p.focused);
    const key = pane?.terminal ?? pane?.pane ?? "";
    const raw = pane?.terminal && terminals().find(t => t.address === key)?.labels?.[LABELS.preview];
    if (this.key === key && this.raw === raw) return;
    if (this.key) {
      const { platform, machine, target, live, ready } = this;
      this.saved.set(this.key, { platform, machine, target, live, ready, url: this.url.value(), raw: this.raw });
    }
    const prev = this.saved.get(key);
    const defaultTarget = this.simulatorHosts()[0] ?? "local";
    const state = prev && prev.raw === raw ? prev : source(pane, raw, defaultTarget);
    this.key = key;
    this.raw = raw;
    this.platform = state.platform;
    this.machine = state.machine;
    this.target = state.target;
    this.live = state.live;
    this.ready = state.ready;
    this.draft = state.url;
    this.url.set_value(this.draft);
    this.menu = false;
    this.invalidate();
    if (!checking() && (this.ready || this.platform !== "web")) this.capture("capture", cx);
    cx.notify();
  }

  select(platform, cx) {
    this.platform = platform;
    this.live = false;
    this.menu = false;
    this.invalidate();
    if (platform !== "web" || this.ready) this.capture("capture", cx);
    cx.notify();
  }

  invalidate() {
    this.version++;
    this.queued = false;
    this.imagePath = null;
    this.error = null;
  }

  capture(action, cx, quiet = false) {
    if (this.busy) {
      if (this.running !== this.version) this.queued = action;
      return;
    }
    const state = {
      version: this.version,
      platform: this.platform,
      target: this.platform === "web" ? this.machine : this.target,
      url: this.platform === "web" ? this.url.value().trim() : "-",
    };
    if (state.platform === "web" && !state.url) { this.error = "Enter a URL"; cx.notify(); return; }
    if (state.platform === "web") this.ready = true;
    this.running = state.version;
    this.busy = true;
    if (!quiet) { this.error = null; cx.notify(); }
    cx.spawn(async cx => {
      try {
        const r = await exec("node", [`${appHome()}/mods/shepherd-live/capture.cjs`, state.platform, state.target, state.url, action], { timeout: 120000 });
        if (state.version !== this.version || state.platform !== this.platform) return;
        if (r.code !== 0) throw new Error(r.stderr?.trim() || "Capture failed");
        const path = r.stdout?.trim();
        if (!path || !path.endsWith(".png") || path.startsWith("/") || path.split("/").includes("..")) throw new Error("Capture returned an invalid path");
        this.imagePath = path;
        this.error = null;
      } catch (e) {
        if (state.version === this.version) {
          this.error = String(e?.message ?? e).slice(0, 180);
          this.imagePath = null;
          this.live = false;
        }
      } finally {
        this.busy = false;
        if (this.queued) {
          const next = this.queued;
          this.queued = false;
          this.capture(next, cx);
        }
        cx.notify();
      }
    });
  }

  render(cx) {
    const t = theme(), web = this.platform === "web";
    const current = web ? this.machine : this.target;
    const hosts = web
      ? ["local", ...machines().filter(m => m.name && (m.layout === "ready" || m.state === "connected")).map(m => m.name)]
      : this.simulatorHosts();
    const title = name => (name === "local" ? "This computer" : name);
    const icon = (file, size = 14) => svg("mods/workspace-chrome/" + file + ".svg").size(size).flex_none();
    const button = (id, tip, child, act, on = false) => h_flex().id("live-" + id).h(28).px(7).flex_none()
      .rounded(6).items_center().justify_center().cursor_pointer().text_size(12)
      .text_color(on ? t.accent : t.muted).when(on, el => el.bg(t.selected))
      .hover(s => s.bg(t.hover).text_color(t.foreground)).tooltip(tip).accessibility_label(tip)
      .on_click((_e, cx) => { cx.stop_propagation(); act(cx); cx.notify(); }).child(child);
    const menu = Popover.new("preview-hosts").anchor("top_left").open(Boolean(this.menu))
      .on_open_change((open, cx) => { this.menu = open; cx.notify(); })
      .trigger(h_flex().id("preview-host").h(30).min_w(0).gap(7).px(9).rounded(7).bg(t.surface)
        .border_1().border_color(t.border).items_center().cursor_pointer().text_color(t.muted)
        .hover(s => s.bg(t.hover)).child(icon(current === "local" ? "monitor" : "server"))
        .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.foreground).child(title(current)))
        .child(icon("chevron-down", 12)))
      .content(v_flex().mt(4).w(205).p(4).rounded(8).bg(t.popover).border_1().border_color(t.border).shadow_md()
        .children(hosts.map(name => h_flex().id("host-" + name).h(29).px(8).rounded(5).gap(6).items_center()
          .text_color(t.foreground).text_size(12).hover(s => s.bg(t.hover)).cursor_pointer()
          .child(div().flex_1().truncate().child(title(name)))
          .when(current === name, el => el.child(icon("check").text_color(t.accent)))
          .on_click((_e, cx) => {
            cx.stop_propagation();
            if (web) this.machine = name;
            else this.target = name;
            this.select(this.platform, cx);
          }))));
    const refresh = this.busy ? icon("spinner").spin(900) : svg("mods/shepherd-workspace/icons/refresh.svg").size(14);
    return v_flex().id("shepherd-live").size_full().min_h(0).bg(t.background).text_color(t.foreground).text_size(13)
      .child(h_flex().h(42).px(11).gap(2).items_center().flex_none()
        .child(div().pl(3).font_semibold().child("Preview")).child(div().flex_1())
        .child(button("pin", this.pinned ? "Follow focused pane" : "Pin this preview", icon(this.pinned ? "pin-off" : "pin"), cx => {
          this.pinned = !this.pinned; this.follow(cx);
        }, this.pinned))
        .child(button("refresh", "Refresh", refresh, cx => this.capture("capture", cx)))
        .child(button("close", "Close preview", icon("x"), () => run("layout.hide", { id: "panel" }))))
      .child(v_flex().flex_none().px(12).pb(12).gap(9).border_b_1().border_color(t.border)
        .child(h_flex().w_full().p(3).gap(3).rounded(8).bg(t.surface)
          .children(["web", "android", "ios"].map(key => h_flex().id("live-" + key).flex_1().h(26).rounded(6)
            .items_center().justify_center().text_size(12).cursor_pointer()
            .when(this.platform === key, el => el.bg(t.raised).text_color(t.foreground).font_semibold())
            .when(this.platform !== key, el => el.text_color(t.muted).hover(s => s.bg(t.hover)))
            .on_click((_e, cx) => this.select(key, cx)).child({ web: "Web", android: "Android", ios: "iOS" }[key]))))
        .child(h_flex().items_center().gap(6)
          .child(div().flex_1().min_w(0).child(menu))
          .when(!web, el => el
            .child(button("start", "Start simulator", "Start", cx => this.capture("start", cx)))
            .child(button("live", "Refresh every three seconds", h_flex().items_center().gap(5)
              .child(div().size(6).rounded(3).bg(this.live ? t.ansi2 : t.dim)).child("Live"), cx => {
                this.live = !this.live;
                if (this.live) this.capture("capture", cx);
              }, this.live))))
        .when(web, el => el.child(Input.new(this.url).w_full().px(9).py(6).rounded(7).bg(t.surface)
          .border_1().border_color(t.border).text_size(12))))
      .child(v_flex().flex_1().min_h(0).p(12).items_center().justify_center().gap(9)
        .when(Boolean(this.imagePath), el => el.child(image(this.imagePath).size_full()))
        .when(!this.imagePath, el => el
          .child(icon(this.busy ? "clock" : "monitor", 24).text_color(t.dim))
          .child(div().text_size(12).text_color(this.error ? t.ansi1 : t.muted)
            .child(this.error || (this.busy ? "Capturing…" : web ? "Enter a URL and press Enter" : "Start a simulator or refresh")))));
  }
}
