// Chat mode: an agent's conversation (Claude Code, Codex, Copilot, Antigravity, OpenCode) as a
// readable page instead of its terminal.
// The Shepherd layout's `conversation` stack holds the tab (`main`) and this page
// (`chat-page`); the tabs bar's Chat button (shepherd-tabs) chooses between them for each
// tab and keeps shared("shepherd.chat")[tab] = the terminal this page shows. The tab's panes
// never change, so other Herdr clients see nothing of it.
//
// Regular agents use transcripts and terminal actions. App Server sessions use the CLI socket.

import { findNode, icon } from "../../core/ui.js";
import { status as gitStatus } from "../../core/git.js";
import { LABELS, SHARED, session as readSession, activity as readActivity } from "../../core/protocol.js";
import { summarizeActivity } from "../../core/activity.js";
import { machineOf as rawMachineOf, localId, shortPath as formatShortPath } from "../../core/platform.js";
import { hash, imageSize, openThing, pickFiles, pasteFiles, fence } from "./helpers.js";
import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex, TextView, TextareaState, Textarea, ScrollHandle, Popover } from "gpui-base";
import { agents, terminals, panes, spaces, layout, hc, exec, watchFolder, theme, shared, settings, window, home, appHome, nextCommand, notify, checking } from "herdr";
import * as fs from "fs/promises";
import { Buffer } from "buffer";
import { READER, PROGRAMS, OPENCODE, LOCATE, CATALOG, SKILL_HOMES, FILES, modeOnScreen, kindOf, KIND_NAMES } from "./reader.js";
import { readLocalJsonl } from "./parser.js";
import { BUILTIN, MODELS, EFFORTS, MODES } from "./commands.js";

const FIRST_BYTES = 4000000;
const KEEP = 600;
const SHOWN = 120;
const SESSIONS = 16;
const RELOCATE_MS = 60000;
const TICK_MS = 250;
const FAST_POLL_MS = 250;
const IDLE_POLL_MS = 2000;
const WATCH_SAFETY_MS = 15000;
const CHATS = SHARED.chat;
const CACHE = "data/shepherd-chat";
const WIDTH = 860;
const IMAGE_EXT = /\.(png|jpe?g|gif|webp)$/i;

const machineOf = address => rawMachineOf(address) || null;
const dirOf = p => { const i = p.lastIndexOf("/"); return i > 0 ? p.slice(0, i) : "/"; };
const delay = (cx, ms) => new Promise((r) => {
  if (cx?.timer?.after) cx.timer.after(ms, () => r());
  else setTimeout(r, ms);
});
const norm = s => String(s ?? "").replace(/<\/?pasted_content[^>]*>/g, "").replace(/\s+/g, " ").trim();
const quote = p => (/^[\w@%+=:,./-]+$/.test(p) ? p : `'${p.replace(/'/g, "'\\''")}'`);
const gitEqual = (a, b) => a === b || (Boolean(a && b) && a.branch === b.branch && a.ahead === b.ahead && a.behind === b.behind && a.dirty === b.dirty);

let keysBound = false;

const shortPath = (p, cwd) => formatShortPath(p, cwd, home());

const firstLine = s => (typeof s === "string" ? s.split("\n").find(l => l.trim()) ?? "" : "");

// Agents name the same tools differently: each call as Claude Code's tool and its inputs.
const TOOL_NAMES = {
  bash: "Bash", shell: "Bash", run_command: "Bash", exec_command: "Bash", run_shell_command: "Bash", powershell: "Bash",
  view: "Read", read: "Read", read_file: "Read", view_file: "Read",
  edit: "Edit", str_replace: "Edit", str_replace_editor: "Edit", replace_file_content: "Edit", replace: "Edit",
  create: "Write", write: "Write", write_file: "Write", write_to_file: "Write",
  grep: "Grep", grep_search: "Grep", rg: "Grep", glob: "Glob", find_by_name: "Glob",
  web_fetch: "WebFetch", webfetch: "WebFetch", read_url_content: "WebFetch", fetch: "WebFetch",
  web_search: "WebSearch", websearch: "WebSearch", search_web: "WebSearch",
  task: "Task", todowrite: "TodoWrite", update_todo: "TodoWrite",
};
function normTool(it) {
  if (it._norm) return it._norm;
  const i = it.input ?? {};
  const name = TOOL_NAMES[String(it.name ?? "").toLowerCase()] ?? it.name ?? "Tool";
  return (it._norm = {
    ...it, name,
    input: {
      ...i,
      command: i.command ?? i.CommandLine ?? i.cmd,
      description: i.description ?? i.toolSummary ?? i.intention,
      file_path: i.file_path ?? i.path ?? i.filePath ?? i.AbsolutePath ?? i.TargetFile ?? i.filename,
      old_string: i.old_string ?? i.old_str ?? i.oldString ?? i.TargetContent,
      new_string: i.new_string ?? i.new_str ?? i.newString ?? i.ReplacementContent,
      content: i.content ?? i.file_text ?? i.CodeContent,
      pattern: i.pattern ?? i.query ?? i.Query,
      url: i.url ?? i.Url,
    },
  });
}

// A tool call in one line: its name as people say it, and what it worked on.
function toolTitle(raw, cwd) {
  if (raw._title && raw._titleCwd === cwd) return raw._title;
  const it = normTool(raw);
  const i = it.input ?? {};
  const mcp = /^mcp__(.+?)__(.+)$/.exec(it.name ?? "");
  const name = mcp ? `${mcp[1]} · ${mcp[2].replace(/_/g, " ")}` : it.name ?? "Tool";
  const str = Object.values(i).find((v) => typeof v === "string") ?? "";
  const summary =
    it.name === "Bash" ? i.description || firstLine(i.command)
    : it.name === "Patch" ? `${shortPath(i.file_path, cwd)}${i.files > 1 ? ` and ${i.files - 1} more` : ""}`
    : ["Read", "Write", "Edit", "MultiEdit", "NotebookEdit"].includes(it.name) ? shortPath(i.file_path ?? i.notebook_path, cwd)
    : it.name === "Grep" ? `${i.pattern ?? ""}${i.path ? ` in ${shortPath(i.path, cwd)}` : ""}`
    : it.name === "Glob" ? i.pattern
    : it.name === "WebFetch" ? i.url
    : it.name === "WebSearch" ? i.query ?? i.pattern
    : it.name === "Task" || it.name === "Agent" ? i.description
    : it.name === "TodoWrite" ? "Update the task list"
    : firstLine(str);
  raw._titleCwd = cwd;
  return (raw._title = { name, summary: (summary ?? "").slice(0, 200) });
}

// Edit's old and new text as removed and added lines.
function diffLines(t, input, mono) {
  const rows = [];
  const add = (sign, text, color) => {
    for (const line of String(text ?? "").split("\n").slice(0, 80)) {
      rows.push(h_flex().w_full().min_w(0).px(8).bg(color + "1c").text_size(11.5).font_family(mono)
        .child(div().w(14).flex_none().text_color(color).child(sign))
        .child(div().flex_1().min_w(0).text_color(t.foreground).child(line || " ")));
    }
  };
  add("-", input.old_string, t.blocked);
  add("+", input.new_string, t.done);
  return v_flex().w_full().rounded(6).overflow_hidden().border(1).border_color(t.border).py(4).children(rows);
}

const newSession = (address) => ({
  address, server: null, path: null, items: [], results: new Map(), unresolved: [], offset: 0, located: 0, searched: false, error: null,
  mode: null, failed: [], pending: [], open: new Set(), shown: SHOWN, draft: "", attach: [], catalog: null, files: null, chosen: null,
  follow: true, rev: 0, lastPoll: 0, lastDataAt: 0, fastUntil: 0, watching: null, repoll: false, forceLocate: false,
});

// Top-K insertion into a tiny sorted array (avoiding O(N log N) sort over 20k files).
function insertTop(top, entry, limit, cmp) {
  let i = top.length;
  if (i === limit && cmp(entry, top[i - 1]) >= 0) return;
  while (i > 0 && cmp(entry, top[i - 1]) < 0) {
    if (i < limit) top[i] = top[i - 1];
    i--;
  }
  if (i < limit) top[i] = entry;
}

const cmpFile = (a, b) => a.r - b.r || a.len - b.len;
const cmpSlash = (a, b) => a.r - b.r || a.bi - b.bi || a.name.localeCompare(b.name);
const BUILTIN_INDEX = BUILTIN.map((c) => ({ ...c, nameLow: c.name.toLowerCase(), descLow: (c.desc ?? "").toLowerCase(), bi: 1 }));

export default class Chat extends View {
  init(_props, cx) {
    this.sessions = new Map(); // address -> its conversation, draft and attachments
    this.s = null;
    this.images = new Map(); // Only in-flight thumbnails need a shared lookup.
    this.menu = null; // the / or @ completion: {type, items, sel, start}
    this.picker = null; // "mode" | "model" | "effort"
    this.lastCanSend = false;
    this.scroll = ScrollHandle.new();
    this.input = TextareaState.new({ placeholder: "Message the agent…   @ for files", rows: 1 });
    this.input.set_auto_grow(1, 10);
    this.input.on("submit", (e, cx) => {
      if (e?.shift) return;
      if (this.menu?.items?.length) return this.accept(this.menu.items[this.menu.sel], cx);
      this.send(cx);
    });
    this.input.on("change", (_e, cx) => this.complete(cx));
    this.input.on("paste_other", (_e, cx) => this.pasted(cx));
    if (checking()) return;
    if (!keysBound) {
      keysBound = true;
      try {
        cx.bind_keys([
          { keystroke: "up", action: "shep_chat_up", context: "ShepChatMenu > Input" },
          { keystroke: "down", action: "shep_chat_down", context: "ShepChatMenu > Input" },
          { keystroke: "tab", action: "shep_chat_accept", context: "ShepChatMenu > Input" },
          { keystroke: "escape", action: "shep_chat_close", context: "ShepChatMenu > Input" },
        ]);
      } catch {}
    }
    fs.mkdir(`${appHome()}/${CACHE}/files`, { recursive: true }).catch(() => {});
    exec("find", [`${appHome()}/${CACHE}`, "-type", "f", "-mtime", "+7", "-delete"]).catch(() => {});
    cx.timer.every(TICK_MS, (cx) => this.tick(cx));
    cx.spawn(async (cx) => {
      for (;;) {
        if ((await nextCommand()) === "focus") this.input.focus();
        cx.notify();
      }
    });
  }

  // ---- where, and which conversation ----

  // The shown tab, and the terminal its chat shows (none while the tab shows its terminals).
  where() {
    const space = spaces().find((s) => s.active);
    const tab = space?.tabs?.find((c) => c.active)?.id ?? null;
    const address = tab ? shared(CHATS)?.[tab] ?? null : null;
    const pane = address ? panes().find((p) => p.terminal === address) ?? null : null;
    return { address, pane, tab, space };
  }

  visible() {
    return findNode(layout(), "conversation")?.active === "chat-page";
  }

  // Makes `address` the shown conversation: the draft and attachments go with the one left.
  use(address) {
    const server = terminals().find(t => t.address === address)?.labels?.[LABELS.chatServer] || null;
    if (this.s?.address === address && this.s.server === server) return this.s;
    if (this.s) this.s.draft = this.input.value();
    let s = this.sessions.get(address) ?? newSession(address);
    if (s.server !== server) {
      s = { ...newSession(address), server, draft: s.draft, attach: s.attach, failed: s.failed };
    }
    this.sessions.delete(address);
    this.sessions.set(address, s);
    if (this.sessions.size > SESSIONS) this.sessions.delete(this.sessions.keys().next().value);
    this.s = s;
    this.input.set_value(s.draft);
    this.lastCanSend = Boolean(s.draft.trim()) || Boolean(s.attach.length);
    this.menu = null;
    this.picker = null;
    s.follow = true;
    this.scrollDown = true;
    return s;
  }

  // Event-driven local transcript watcher: wakes in <5ms when the agent writes a line.
  watchSession(cx, s) {
    const path = s.path;
    if (!path || machineOf(s.address) || s.kind === "opencode" || typeof watchFolder !== "function") return;
    if (s.watching === path) return;
    s.watching = path;
    const dir = dirOf(path);
    cx.spawn(async (cx) => {
      try {
        while (s.watching === path && s.path === path && this.sessions.get(s.address) === s) {
          const changed = await watchFolder(dir);
          if (s.watching !== path || s.path !== path || this.sessions.get(s.address) !== s) break;
          if (!Array.isArray(changed) || changed.some((p) => p === path || p === dir)) {
            if (this.visible() && this.s === s) {
              if (s.busy) s.repoll = true;
              else this.poll(cx, s);
            } else {
              s.lastPoll = 0;
            }
          }
        }
      } catch {
        if (s.watching === path) s.watching = null;
      }
    });
  }

  // A hidden page or minimized window does nothing: no transcript reads.
  tick(cx) {
    if (!this.visible() || window()?.visible === false) return;
    const { address, pane, space } = this.where();
    if (!address) return;
    const s = this.use(address);
    const now = Date.now();
    if (s.chosen && now - s.chosen.at > 30000) { s.chosen = null; cx.notify(); }
    if (s.server) s.cwd = pane?.cwd;
    else if (pane?.cwd && s.cwd && pane.cwd !== s.cwd) s.forceLocate = true;
    const agent = agents().find((a) => a.address === address);
    const working = (agent?.status ?? pane?.status) === "working";
    const interval = s.server ? (s.turn ? 400 : 1500) : !s.path ? 1000
      : s.watching === s.path ? WATCH_SAFETY_MS
      : (working || now < (s.fastUntil ?? 0)) ? FAST_POLL_MS
      : IDLE_POLL_MS;
    if (s.forceLocate || now - (s.lastPoll ?? 0) >= interval) this.poll(cx, s);
    this.pollGit(cx, s, space, pane);
  }

  async rpc(s, request) {
    const args = ["chat", "rpc", localId(s.address), s.server, JSON.stringify(request)];
    const r = await exec("shepherd", args, { on: machineOf(s.address), timeout: 12000 });
    if (r.code !== 0) throw Error(r.stderr || "Check the terminal connection.");
    const data = JSON.parse(r.stdout);
    if (!data.ok) throw Error(data.error || "No response from the chat server.");
    return data;
  }

  async refreshServer(s) {
    const data = await this.rpc(s, { op: "read", since: s.offset });
    if (s.offset === data.rev && !s.error && s.actions?.length) return false;
    s.error = null;
    s.offset = data.rev;
    s.agent = data.agent;
    s.actions = data.actions;
    s.turn = data.turn;
    s.request = data.request;
    s.settings = { model: data.model };
    for (const item of data.items) {
      const i = s.items.findIndex(it => it.id === item.id);
      if (i < 0) s.items.push(item);
      else s.items[i] = item;
      if (item.k === "tool") s.results.set(item.id, item.result);
    }
    while (s.items.length > KEEP) s.results.delete(s.items.shift().id);
    s.rev++;
    if (!s.follow && data.items.length) s.unread = true;
    if (s.follow && this.s === s) this.scrollDown = true;
    return true;
  }

  // Finds the session's transcript from the agent's process, then reads what is new in it.
  poll(cx, s) {
    if (s.busy) { s.repoll = true; return; }
    s.busy = true;
    s.lastPoll = Date.now();
    cx.spawn(async (cx) => {
      const on = machineOf(s.address);
      let changed = false;
      try {
        if (s.server) {
          s.forceLocate = false;
          changed = await this.refreshServer(s);
          return;
        }
        const now = Date.now();
        const needsLocate = !s.path || s.forceLocate || (now - s.located > RELOCATE_MS && now - (s.lastDataAt ?? 0) > 15000);
        if (needsLocate) {
          s.forceLocate = false;
          s.located = now;
          const got = await hc(["get", s.address, "--json"]);
          const info = JSON.parse(got.stdout || "{}");
          s.cwd = info?.foreground?.cwd ?? info?.cwd ?? s.cwd;
          const kind = kindOf(info?.status?.app) ?? kindOf(info?.foreground?.name) ?? kindOf(info?.foreground?.argv?.[0]) ?? s.kind;
          if (kind !== s.kind) {
            Object.assign(s, { kind, path: null, watching: null, catalog: null, items: [], results: new Map(), rev: s.rev + 1 });
            changed = true;
          }
          const pid = info?.foreground?.pid;
          const script = LOCATE[kind];
          const r = script && Number.isInteger(pid)
            ? await exec("sh", ["-c", script, "sh", String(pid), s.cwd ?? "", info?.status?.title ?? ""], { on, timeout: 10000 }) : null;
          const path = r?.stdout?.trim().split("\n")[0] || null;
          if (!s.searched) { s.searched = true; changed = true; }
          if ((path || kind === "codex") && path !== s.path) {
            Object.assign(s, {
              path, watching: null, items: [], results: new Map(), unresolved: [], open: new Set(),
              offset: 0, shown: SHOWN, follow: true, usage: null, settings: {}, rev: (s.rev ?? 0) + 1,
            });
            changed = true;
          }
          if (!s.path) return;
          this.watchSession(cx, s);
        }
        const path = s.path;
        let out = null;
        if (!on && s.kind !== "opencode") {
          out = await readLocalJsonl(fs, path, s.offset, FIRST_BYTES, s.kind).catch(() => null);
        }
        if (!out) {
          const r = s.kind === "opencode"
            ? await exec("python3", ["-I", "-c", OPENCODE, ...path.split("\t"), String(s.offset)], { on, timeout: 20000 })
            : await exec("sh", ["-c", READER, "sh", path, String(s.offset), String(FIRST_BYTES), PROGRAMS[s.kind]], { on, timeout: 20000 });
          if (path !== s.path) return;
          out = JSON.parse(r.stdout || "{}");
        }
        if (path !== s.path) return;
        if (out.error) throw Error(out.error);
        if (out.reset && (s.items.length || s.results.size)) {
          s.items = []; s.results.clear(); s.unresolved = []; s.open.clear();
          s.rev = (s.rev ?? 0) + 1;
          changed = true;
        }
        s.offset = out.end ?? s.offset;
        if (s.error) { s.error = null; changed = true; }
        if (out.items?.length) {
          s.lastDataAt = Date.now();
          this.take(s, out.items, cx);
          changed = true;
        }
      } catch (error) {
        const msg = String(error?.message ?? error).split("\n")[0].slice(0, 200);
        if (s.error !== msg) { s.error = msg; changed = true; }
      } finally {
        s.busy = false;
        if (changed) cx.notify();
        if (s.repoll && this.visible() && this.s === s) {
          s.repoll = false;
          this.poll(cx, s);
        }
      }
    });
  }

  take(s, items, cx) {
    const unresolved = s.unresolved ?? (s.unresolved = []);
    const pending = s.pending ?? (s.pending = []);
    for (let idx = 0; idx < items.length; idx++) {
      const it = items[idx];
      if (it.k === "mode") { s.mode = it.mode; continue; }
      if (it.k === "settings") { s.settings = { ...(s.settings ?? {}), ...Object.fromEntries(Object.entries(it).filter(([k, v]) => k !== "k" && v != null)) }; continue; }
      if (it.k === "usage") { s.usage = it; continue; }
      if (it.images?.length) for (const img of it.images) this.cacheImage(img, cx);
      if (it.k === "result") {
        // agy names no call: pop the most recent unresolved tool call in O(1).
        let of = it.of;
        if (of == null) {
          while (unresolved.length) {
            const cand = unresolved.pop();
            if (s.results.has(cand) && s.results.get(cand) === null) { of = cand; break; }
          }
        }
        if (of != null && s.results.has(of)) s.results.set(of, it);
        continue;
      }
      if (it.k === "user" && pending.length) {
        const n = norm(it.text);
        let i = pending.findIndex((p) => n && (n === norm(p.text) || n.includes(norm(p.text)) || norm(p.text).includes(n)));
        if (i < 0 && Date.parse(it.ts) >= pending[0].at - 5000) i = 0;
        if (i >= 0) pending.splice(i, 1);
      }
      if (it.k === "tool") {
        s.results.set(it.id, null);
        unresolved.push(it.id);
      }
      s.items.push(it);
    }
    if (s.items.length > KEEP) {
      for (const it of s.items.splice(0, s.items.length - KEEP)) {
        if (it.k !== "tool") continue;
        s.results.delete(it.id);
        s.open.delete(it.id);
        s.open.delete(`grp-${it.id}`);
      }
    }
    if (unresolved.length > KEEP * 2) {
      s.unresolved = unresolved.filter((id) => s.results.has(id) && s.results.get(id) === null);
    }
    s.rev = (s.rev ?? 0) + 1;
    if (!s.follow && items.some(it => ["user", "assistant", "note", "tool"].includes(it.k))) s.unread = true;
    if (s.follow && s === this.s) this.scrollDown = true;
  }

  // ---- images ----

  // Metadata lives as long as the message or attachment that displays it.
  cacheImage(img, cx) {
    if (img.thumbnail) return;
    const ref = img.data ? hash(img.data.slice(0, 4096) + img.data.length) : hash(img.path);
    const data = img.data;
    delete img.data;
    img.thumbnail = this.images.get(ref);
    if (img.thumbnail) return;
    img.thumbnail = {};
    this.images.set(ref, img.thumbnail);
    const ext = (img.media?.split("/")[1] ?? img.path?.split(".").pop() ?? "png").replace("jpeg", "jpg").toLowerCase();
    const rel = `${CACHE}/${ref}.${ext}`, abs = `${appHome()}/${rel}`;
    cx.spawn(async (cx) => {
      try {
        const buf = data ? Buffer.from(data, "base64") : Buffer.from(await fs.readFile(img.path));
        if (data) await fs.writeFile(abs, buf);
        else if ((await exec("cp", [img.path, abs])).code !== 0) throw Error("copy failed");
        const size = imageSize(buf) ?? { w: 320, h: 240 };
        Object.assign(img.thumbnail, { rel, abs, ...size });
      } catch {
        img.thumbnail.failed = true;
      } finally {
        this.images.delete(ref);
      }
      cx.notify();
    });
  }

  thumb(t, id, img, maxW, maxH) {
    const c = img.thumbnail;
    if (!c?.rel && !c?.failed) return div().id(id).w(Math.min(maxW, 120)).h(Math.min(maxH, 80)).rounded(8).bg(t.hover);
    if (c.failed) return div().id(id).px(8).py(4).rounded(6).bg(t.hover).text_size(11).text_color(t.dim).child("image");
    const k = Math.min(1, maxW / c.w, maxH / c.h);
    return div().id(id).flex_none().rounded(8).overflow_hidden().border(1).border_color(t.border).cursor_pointer()
      .hover((s) => s.opacity(0.85)).tooltip("Open full size")
      .on_click((_e, cx) => { cx.stop_propagation(); openThing(c.abs); })
      .child(image(c.rel).w(Math.max(24, Math.round(c.w * k))).h(Math.max(24, Math.round(c.h * k))));
  }

  // ---- protocol v2 action channel (`shepherd act`) ----

  act(address, args) {
    const on = machineOf(address);
    const target = localId(address);
    return exec("shepherd", ["act", target, ...args], { on, timeout: 8000 })
      .catch((e) => ({ code: 1, stdout: "", stderr: String(e) }));
  }

  respond(cx, address, choice, { id = null, keys = null } = {}) {
    const args = ["respond", String(choice)];
    if (id) args.push("--id", id);
    if (Array.isArray(keys) && keys.length) args.push("--keys", keys.join(","));
    cx.spawn(async (cx) => {
      const r = await this.act(address, args);
      if (r.code === 10) {
        notify({ title: "Prompt already changed", body: "The agent moved past that request.", level: "warning" });
      } else if (r.code !== 0) {
        notify({ title: "Could not answer", body: (r.stderr || r.stdout || "").slice(0, 160), level: "error" });
      }
      cx.notify();
    });
    cx.notify();
  }

  // ---- composing ----

  // The / or @ word at the cursor, and what it could become.
  // Only notifies GPUI when completion opens/updates or the Send button state flips.
  complete(cx) {
    const s = this.s;
    if (!s) return;
    const value = this.input.value();
    const canSend = Boolean(value.trim()) || Boolean(s.attach.length);
    const canSendChanged = canSend !== this.lastCanSend;
    this.lastCanSend = canSend;
    const hadMenu = Boolean(this.menu);
    const cursor = Math.min(value.length, this.input.selected_range()?.start ?? value.length);
    const before = value.slice(0, cursor);
    const slash = s.server ? null : /^\/(\S*)$/.exec(before);
    const at = !slash && before.includes("@") ? /(?:^|\s)@([^\s@]*)$/.exec(before) : null;
    if (slash) {
      if (!s.catalog) this.loadCatalog(cx, s);
      const q = slash[1].toLowerCase();
      const seen = new Set();
      const top = [];
      const scan = (list) => {
        for (let i = 0; i < list.length; i++) {
          const c = list[i];
          if (seen.has(c.name)) continue;
          seen.add(c.name);
          const r = c.nameLow.startsWith(q) ? 0 : c.nameLow.includes(q) ? 1 : (q && c.descLow.includes(q)) ? 2 : -1;
          if (r >= 0) insertTop(top, { ...c, r, type: "slash" }, 8, cmpSlash);
        }
      };
      if (s.catalog) scan(s.catalog);
      if (s.kind === "claude") scan(BUILTIN_INDEX);
      this.menu = { type: "slash", items: top, sel: Math.min(this.menu?.type === "slash" ? this.menu.sel : 0, Math.max(0, top.length - 1)), start: 0, cursor, loading: !s.catalog };
      cx.notify();
    } else if (at) {
      if (!s.files) this.loadFiles(cx, s);
      const q = at[1].toLowerCase();
      const files = s.files ?? [];
      const top = [];
      for (let i = 0; i < files.length; i++) {
        const f = files[i];
        const r = !q ? 3 : f.base.startsWith(q) ? 0 : f.base.includes(q) ? 1 : f.low.includes(q) ? 2 : -1;
        if (r >= 0) insertTop(top, { type: "file", name: f.p, r, len: f.p.length }, 8, cmpFile);
      }
      this.menu = { type: "file", items: top, sel: Math.min(this.menu?.type === "file" ? this.menu.sel : 0, Math.max(0, top.length - 1)), start: cursor - at[1].length - 1, cursor, loading: !s.files };
      cx.notify();
    } else {
      this.menu = null;
      if (hadMenu || canSendChanged) cx.notify();
    }
  }

  loadCatalog(cx, s) {
    if (s.catalogBusy) return;
    s.catalogBusy = true;
    cx.spawn(async (cx) => {
      const r = await exec("sh", ["-c", CATALOG, "sh", s.cwd ?? ".", ...(SKILL_HOMES[s.kind] ?? [])], { on: machineOf(s.address), timeout: 15000 }).catch(() => null);
      s.catalog = (r?.stdout ?? "").split("\n").filter(Boolean).map((l) => {
        const [kind, name, desc] = l.split("\t");
        return { kind, name, desc, nameLow: (name ?? "").toLowerCase(), descLow: (desc ?? "").toLowerCase(), bi: kind === "builtin" ? 1 : 0 };
      });
      s.catalogBusy = false;
      if (this.menu?.type === "slash") this.complete(cx);
      else cx.notify();
    });
  }

  loadFiles(cx, s) {
    if (s.filesBusy) return;
    s.filesBusy = true;
    cx.spawn(async (cx) => {
      const r = await exec("sh", ["-c", FILES, "sh", s.cwd ?? "."], { on: machineOf(s.address), timeout: 15000 }).catch(() => null);
      s.files = (r?.stdout ?? "").split("\n").filter(Boolean).map((p) => ({
        p, low: p.toLowerCase(), base: p.slice(p.lastIndexOf("/") + 1).toLowerCase(),
      }));
      s.filesBusy = false;
      if (this.menu?.type === "file") this.complete(cx);
      else cx.notify();
    });
  }

  accept(item, cx) {
    const m = this.menu;
    if (!item || !m) return;
    const value = this.input.value();
    const next = item.type === "slash" ? `/${item.name} ${value.slice(m.cursor).trimStart()}`
      : `${value.slice(0, m.start)}@${item.name} ${value.slice(m.cursor).trimStart()}`;
    this.menu = null;
    this.input.set_value(next);
    this.input.focus();
    cx.notify();
  }

  moveMenu(d, cx) {
    if (!this.menu?.items?.length) return;
    this.menu.sel = (this.menu.sel + d + this.menu.items.length) % this.menu.items.length;
    cx.notify();
  }

  addFiles(paths, cx) {
    const s = this.s;
    if (!s) return;
    this.input.focus();
    cx.spawn(async (cx) => {
      for (const src of paths) {
        const name = src.split("/").pop();
        const path = `${appHome()}/${CACHE}/files/${Date.now()}-${name}`;
        // A screenshot dragged from its thumbnail is a file macOS deletes moments later.
        if ((await exec("cp", ["-R", src, path]).catch(() => ({ code: 1 }))).code !== 0) { notify({ title: `Could not attach ${name}`, level: "error" }); continue; }
        const a = { path, name, image: IMAGE_EXT.test(name) ? { path } : null };
        if (a.image) this.cacheImage(a.image, cx);
        s.attach.push(a);
      }
      cx.notify();
    });
  }

  pasted(cx) {
    cx.spawn(async (cx) => {
      const paths = await pasteFiles(`${appHome()}/${CACHE}/files/paste-${Date.now()}.png`);
      if (paths.length) this.addFiles(paths, cx);
      else notify({ title: "Nothing to paste", body: "The clipboard holds no text, image or file.", level: "warning" });
      cx.notify();
    });
  }

  // Reuse workspace's shared Git status when it matches; otherwise poll at most every 15s.
  pollGit(cx, s, space, pane) {
    const sharedGit = space?.id ? shared(SHARED.spacesGit)?.[space.id] : null;
    if (sharedGit?.branch && (!pane?.branch || sharedGit.branch === pane.branch)) {
      if (!gitEqual(s.git, sharedGit)) { s.git = sharedGit; cx.notify(); }
      return;
    }
    if (s.gitBusy || !s.cwd || Date.now() - (s.gitAt ?? 0) < 15000) return;
    s.gitBusy = true;
    s.gitAt = Date.now();
    cx.spawn(async (cx) => {
      const location = { on: machineOf(s.address), cwd: s.cwd, timeout: 10000 };
      const { info } = await gitStatus(exec, location).catch(() => ({}));
      if (info?.branch === "(detached)") {
        const head = await exec("git", ["rev-parse", "--short", "HEAD"], location).catch(() => null);
        info.branch = head?.stdout?.trim();
      }
      const next = info?.branch ? info : null;
      const changed = !gitEqual(s.git, next);
      s.git = next;
      s.gitBusy = false;
      if (changed) cx.notify();
    });
  }

  send(cx) {
    const s = this.s;
    if (!s) return;
    const draft = this.input.value();
    const text = draft.trim();
    const files = s.attach.map((a) => a.path);
    if (!text && !files.length) return;
    const address = s.address;
    const agent = agents().find((a) => a.address === address);
    if (s.server && (!s.actions?.includes("send") || s.sending || s.error)) return;
    const terminal = terminals().find(t => t.address === address);
    if (terminal && (terminal.labels?.[LABELS.chatServer] || null) !== s.server) return;
    const status = agent?.status ?? panes().find(p => p.terminal === address)?.status;
    if (!s.server && (status === "blocked" || readActivity(terminal)?.phase === "blocked")) {
      notify({ title: "The agent is waiting for an answer", body: "Pick one of its choices first.", level: "warning" });
      return;
    }
    const attach = s.attach;
    const images = s.attach.filter((a) => a.image).map((a) => a.image);
    this.input.set_value("");
    this.lastCanSend = false;
    s.attach = [];
    this.menu = null;
    const item = { k: "user", id: `pending-${Date.now()}`, text, images, at: Date.now(), pending: true };
    if (s.server || !/^\//.test(text)) { s.pending.push(item); s.rev = (s.rev ?? 0) + 1; }
    else if (/^\/(clear|resume)\b/.test(text)) s.forceLocate = true;
    s.follow = true;
    s.sending = Boolean(s.server);
    s.fastUntil = Date.now() + 6000;
    this.scrollDown = true;
    cx.spawn(async (cx) => {
      const paths = [];
      const fail = error => {
        s.pending = s.pending.filter(p => p !== item);
        s.failed.push({ text: draft, attach, error: String(error).split("\n")[0].slice(0, 160) });
        s.sending = false;
        s.rev++;
        cx.notify();
      };
      for (const f of files) {
        if (machineOf(address)) {
          const r = await hc(["put", address, f, "--json"]).catch(() => null);
          let landed = null;
          try { landed = JSON.parse(r?.stdout ?? "")?.path ?? null; } catch {}
          if (r?.code !== 0 || !landed) return fail(`Could not copy ${f.split("/").pop()} to ${machineOf(address)}`);
          paths.push(landed);
        } else paths.push(f);
      }
      const message = [...paths.map(quote), text].filter(Boolean).join(" ");
      if (s.server) {
        try {
          const revision = s.offset;
          await this.rpc(s, { op: "send", text: message });
          if (revision === s.offset) s.actions = [];
          s.pending = s.pending.filter(p => p !== item);
          s.sending = false;
          s.rev++;
          this.poll(cx, s);
          cx.notify();
        } catch (error) { fail(error.message); }
        return;
      }
      if (this.sessions.get(address) !== s) return fail("The conversation changed.");
      // Direct hc send avoids booting Node.js through `shepherd act prompt`.
      const r = await hc(["send", address, message]).catch((e) => ({ code: 1, stdout: "", stderr: String(e) }));
      if (r.code !== 0) {
        fail(r.stderr || r.stdout || "Could not confirm delivery");
      } else {
        item.sent = true;
        cx.notify();
        this.poll(cx, s);
      }
    });
    cx.notify();
  }

  serverAction(cx, s, action) {
    if (this.s !== s || s.turn !== action.turn) return;
    cx.spawn(async cx => {
      try { await this.rpc(s, action); }
      catch (error) { notify({ title: s.agent?.name ?? "Chat", body: error.message, level: "warning" }); }
      this.poll(cx, s);
    });
  }

  stop(cx, address) {
    cx.spawn(async () => { await this.act(address, ["cancel"]); });
  }

  // ---- mode, model, effort ----

  idleFor(address, what) {
    const st = agents().find((a) => a.address === address)?.status;
    if (st === "working" || st === "blocked") {
      notify({ title: `Can't change the ${what} now`, body: st === "working" ? "Wait for the agent to finish its turn." : "Answer the agent's question first.", level: "warning" });
      return false;
    }
    return true;
  }

  // Claude Code saves /model and /effort as the default for new sessions: its settings go back.
  setModel(cx, kind, id) {
    const s = this.s;
    if (!s || !this.idleFor(s.address, kind)) return;
    this.picker = null;
    s.chosen = { ...(s.chosen ?? {}), [kind]: id, at: Date.now() };
    const on = machineOf(s.address);
    const keep = String.raw`f="$HOME/.claude/settings.json"; case "$1" in save) [ -f "$f" ] && cp "$f" "$f.shepherd-chat";; back) [ -f "$f.shepherd-chat" ] && mv "$f.shepherd-chat" "$f";; esac; exit 0`;
    cx.spawn(async (cx) => {
      await exec("sh", ["-c", keep, "sh", "save"], { on }).catch(() => {});
      try {
        const r = await hc(["send", s.address, `/${kind} ${id}`]);
        if (r.code !== 0) throw Error(r.stderr || r.stdout);
        await delay(cx, 1500);
      } catch (e) {
        notify({ title: `Could not set the ${kind}`, body: String(e?.message ?? e).slice(0, 160), level: "error" });
        s.chosen = null;
      } finally {
        await exec("sh", ["-c", keep, "sh", "back"], { on }).catch(() => {});
        cx.notify();
      }
    });
    cx.notify();
  }

  // Claude Code cycles its permission modes with shift+tab: press until its footer shows the one picked.
  setMode(cx, id) {
    const s = this.s;
    if (!s || !this.idleFor(s.address, "mode")) return;
    this.picker = null;
    s.chosen = { ...(s.chosen ?? {}), mode: id, at: Date.now() };
    cx.spawn(async (cx) => {
      let now = null;
      for (let i = 0; i < 6; i++) {
        const screen = (await hc(["read", s.address, "--lines", "0"]).catch(() => ({ stdout: "" }))).stdout;
        now = modeOnScreen(screen.split("\n").filter((l) => l.trim()).slice(-4).join("\n"));
        if (now === id) break;
        await hc(["keys", s.address, "shift+tab"]).catch(() => {});
        await delay(cx, 400);
      }
      if (now !== id) notify({ title: "That mode isn't available", body: "Claude Code offers it only when started with it.", level: "warning" });
      s.mode = now;
      s.chosen = { ...(s.chosen ?? {}), mode: null };
      cx.notify();
    });
    cx.notify();
  }

  // ---- drawing ----

  markdown(t, id, text, size = 14) {
    return TextView.markdown(id, text).selectable(true).w_full().text_size(size).text_color(t.foreground)
      .on_link_click((url) => { if (/^https?:\/\//.test(url)) openThing(url); });
  }

  // One row of the conversation, centered in its column.
  row(id, child) {
    return h_flex().id(id).w_full().flex_none().justify_center().px(24).child(div().w_full().max_w(WIDTH).child(child));
  }

  userBubble(t, it) {
    const images = it.images ?? [];
    return h_flex().id(`u-${it.id}`).w_full().justify_end()
      .child(v_flex().max_w(Math.round(WIDTH * 0.78)).gap(6).items_end()
        .when(images.length > 0, (el) => el.child(h_flex().gap(6).flex_wrap().justify_end()
          .children(images.map((img, i) => this.thumb(t, `ui-${it.id}-${i}`, img, 260, 180)))))
        .when(Boolean(it.text), (el) => el.child(div().px(14).py(9).rounded(16).bg(t.accent + "24")
          .when(Boolean(it.pending), (e) => e.opacity(0.65))
          .child(this.markdown(t, `um-${it.id}`, it.text, 13.5))))
        .when(Boolean(it.pending), el => el.child(div().text_size(10.5).text_color(t.dim)
          .child(it.sent ? "Sent · waiting for transcript" : "Sending…"))));
  }

  toolCard(t, it, cwd, working, mono) {
    const s = this.s;
    const r = s.results.get(it.id);
    const open = s.open.has(it.id);
    const { name, summary } = toolTitle(it, cwd);
    const mark = r ? (r.err ? div().size(7).flex_none().rounded(4).bg(t.blocked) : svg("mods/workspace-chrome/check.svg").size(12).flex_none().text_color(t.done))
      : working ? svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900)
      : div().size(7).flex_none().rounded(4).border(1.5).border_color(t.dim);
    const n = normTool(it);
    const i = n.input;
    const body = () => {
      const parts = [];
      if (n.name === "Bash" && i.command) parts.push(this.markdown(t, `ti-${it.id}`, fence(i.command, "sh"), 12));
      else if (n.name === "Edit" && (i.old_string || i.new_string)) parts.push(diffLines(t, i, mono));
      else if (n.name === "Write" && i.content) parts.push(this.markdown(t, `ti-${it.id}`, fence(i.content), 12));
      else if (n.name === "Patch" && i.diff) parts.push(this.markdown(t, `ti-${it.id}`, fence(i.diff, "diff"), 12));
      else if (typeof i.code === "string") parts.push(this.markdown(t, `ti-${it.id}`, fence(i.code, "js"), 12));
      else if (Object.keys(it.input ?? {}).length) parts.push(this.markdown(t, `ti-${it.id}`, fence(JSON.stringify(it.input, null, 2), "json"), 12));
      if (r?.text) parts.push(v_flex().id(`tr-${it.id}`).max_h(320).overflow_y_scrollbar().rounded(6).bg(t.canvas ?? t.chrome)
        .child(div().px(2).child(this.markdown(t, `trm-${it.id}`, fence(r.text), 11.5))));
      return v_flex().pl(22).pt(4).pb(6).gap(6).children(parts);
    };
    return v_flex().id(`tool-${it.id}`).w_full()
      .child(h_flex().id(`th-${it.id}`).h(26).px(8).gap(8).items_center().rounded(6).text_size(12)
        .cursor_pointer().hover((st) => st.bg(t.hover))
        .on_click((_e, cx) => { open ? s.open.delete(it.id) : s.open.add(it.id); cx.notify(); })
        .child(h_flex().w(14).flex_none().justify_center().child(mark))
        .child(div().flex_none().font_medium().text_color(r?.err ? t.blocked : t.muted).child(name))
        .child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(summary))
        .child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(11).flex_none().text_color(t.dim)))
      .when(open, (el) => el.child(body()));
  }

  // A run of tool calls: one line that opens to each call. Images they returned show anyway.
  toolGroup(t, id, tools, cwd, working, mono, last) {
    const s = this.s;
    const open = s.open.has(id) || (last && working);
    const results = tools.map((it) => s.results.get(it.id));
    const running = working && results.some((r) => !r);
    const failed = results.some((r) => r?.err);
    const names = [...new Set(tools.map((it) => toolTitle(it, cwd).name))];
    const head = tools.length === 1 ? toolTitle(tools[0], cwd) : { name: `${tools.length} tool calls`, summary: names.slice(0, 4).join(", ") + (names.length > 4 ? "…" : "") };
    const images = results.flatMap((r) => r?.images ?? []);
    return v_flex().id(id).w_full().gap(4)
      .child(h_flex().id(`${id}-h`).h(30).px(10).gap(8).items_center().rounded(8).bg(t.surface ?? t.raised).border(1).border_color(t.border)
        .text_size(12).cursor_pointer().hover((st) => st.bg(t.hover))
        .on_click((_e, cx) => { s.open.has(id) ? s.open.delete(id) : s.open.add(id); cx.notify(); })
        .child(h_flex().w(14).flex_none().justify_center().child(running ? svg("mods/workspace-chrome/spinner.svg").size(12).text_color(t.working).spin(900)
          : failed ? div().size(7).rounded(4).bg(t.blocked) : svg("mods/workspace-chrome/check.svg").size(12).text_color(t.done)))
        .child(div().flex_none().font_medium().text_color(t.muted).child(head.name))
        .child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(head.summary ?? ""))
        .child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(11).flex_none().text_color(t.dim)))
      .when(open && tools.length > 1, (el) => el.child(v_flex().pl(6).children(tools.map((it) => this.toolCard(t, it, cwd, working, mono)))))
      .when(open && tools.length === 1, (el) => el.child(this.toolCard(t, tools[0], cwd, working, mono)))
      .when(images.length > 0, (el) => el.child(h_flex().pl(4).gap(6).flex_wrap().children(images.map((img, i) => this.thumb(t, `${id}-img-${i}`, img, 360, 240)))));
  }

  promptCard(t, address, attention) {
    if (!attention) return null;
    const choices = Array.isArray(attention.choices) ? attention.choices : [];
    const keyButton = (id, label, choice, keys = null) => h_flex().id(id).h(26).px(10).flex_none().items_center().rounded(6).border(1).border_color(t.input ?? t.border)
      .text_size(12).text_color(t.foreground).cursor_pointer().hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => this.respond(cx, address, choice, { id: attention.id, keys })).child(label);
    return v_flex().id("prompt").w_full().p(12).gap(8).rounded(12).bg(t.blocked + "12").border(1).border_color(t.blocked + "66")
      .child(h_flex().gap(8).items_center()
        .child(div().px(6).h(18).flex().items_center().rounded(5).bg(t.blocked + "26").text_size(10.5).font_semibold().text_color(t.blocked).child("Needs you"))
        .child(div().flex_1().min_w(0).truncate().text_size(12.5).font_medium().text_color(t.foreground).child(attention.prompt || attention.kind || "The agent is waiting for you")))
      .when(choices.length > 0, (el) => el.child(v_flex().gap(4).children(choices.map((c, i) =>
        h_flex().id(`po-${c.id}`).min_h(30).px(10).py(4).gap(10).items_center().rounded(7)
          .border(1).border_color(i === 0 ? t.accent : t.border).bg(t.background)
          .cursor_pointer().hover((s) => s.bg(t.hover).border_color(t.accent))
          .on_click((_e, cx) => this.respond(cx, address, c.id, { id: attention.id, keys: c.keys ?? null }))
          .child(div().size(18).flex_none().rounded(5).bg(t.hover).flex().items_center().justify_center().text_size(11).font_semibold().text_color(t.foreground).child(String(i + 1)))
          .child(div().flex_1().min_w(0).text_size(12.5).text_color(t.foreground).child(c.label))))))
      .child(h_flex().gap(6).items_center()
        .when(choices.length === 0, (el) => el
          .child(keyButton("pk-enter", "Enter", "enter", ["enter"]))
          .child(keyButton("pk-up", "↑", "up", ["up"]))
          .child(keyButton("pk-down", "↓", "down", ["down"])))
        .child(keyButton("pk-esc", "Esc", "esc", ["esc"]))
        .child(div().flex_1())
        .child(div().text_size(10.5).text_color(t.dim).child("Protocol v2 · shepherd act")));
  }

  // The / and @ completions, above the message box.
  menuPanel(t) {
    const m = this.menu;
    if (!m) return null;
    const empty = m.loading ? "Loading…" : m.type === "slash" ? "No command or skill matches" : "No file matches";
    return v_flex().id("complete").w_full().p(4).gap(1).rounded(10).bg(t.popover).border(1).border_color(t.border)
      .when(m.items.length === 0, (el) => el.child(div().px(10).py(6).text_size(12).text_color(t.dim).child(empty)))
      .children(m.items.map((it, i) => h_flex().id(`cm-${i}`).h(30).px(10).gap(10).items_center().rounded(7)
        .when(i === m.sel, (el) => el.bg(t.selected)).cursor_pointer().hover((s) => s.bg(t.hover))
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click((_e, cx) => this.accept(it, cx))
        .child(div().flex_none().text_size(12.5).font_medium().text_color(t.foreground).child(it.type === "slash" ? `/${it.name}` : it.name))
        .when(it.type === "slash", (el) => el
          .child(div().flex_none().px(5).h(15).flex().items_center().rounded(4).bg(t.hover).text_size(9.5).text_color(t.dim)
            .child(it.kind === "builtin" ? "command" : it.kind))
          .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.dim).child(it.desc ?? "")))))
      .child(div().px(10).pt(3).pb(2).text_size(10.5).text_color(t.dim).child("↑↓ to move · Tab or Enter to pick · Esc to close"));
  }

  // The mode, model and effort choices, above the message box.
  pickerPanel(t, current, kind) {
    const list = kind === "mode" ? MODES : kind === "model" ? MODELS : EFFORTS;
    const title = kind === "mode" ? "Permission mode" : kind === "model" ? "Model" : "Effort";
    return v_flex().id(`picker-${kind}`).mb(6).w(320).p(4).gap(1).rounded(10).bg(t.popover).border(1).border_color(t.border).shadow_md()
      .child(div().px(10).pt(4).pb(2).text_size(10.5).font_medium().text_color(t.dim).child(title.toUpperCase()))
      .children(list.map((o) => {
        const on = o.id === current[kind];
        return h_flex().id(`pk-${kind}-${o.id}`).min_h(30).px(10).py(4).gap(10).items_center().rounded(7)
          .when(on, (el) => el.bg(t.selected)).cursor_pointer().hover((s) => s.bg(t.hover))
          .on_click((_e, cx) => (kind === "mode" ? this.setMode(cx, o.id) : this.setModel(cx, kind, o.id)))
          .child(v_flex().flex_1().min_w(0)
            .child(div().text_size(12.5).text_color(t.foreground).child(o.name))
            .when(Boolean(o.hint), (el) => el.child(div().truncate().text_size(11).text_color(t.dim).child(o.hint))))
          .when(on, (el) => el.child(svg("mods/workspace-chrome/check.svg").size(13).flex_none().text_color(t.accent)));
      }));
  }

  // A chip that opens its choices above it; a press outside, or Esc, closes them.
  chip(t, kind, label, current) {
    const open = this.picker === kind;
    const trigger = h_flex().id(`chip-${kind}`).h(26).px(9).gap(5).flex_none().items_center().rounded(13).text_size(11.5)
      .bg(open ? t.selected : t.background).border(1).border_color(open ? t.accent + "66" : t.border)
      .text_color(open ? t.foreground : t.muted).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
      .child(label)
      .child(svg("mods/workspace-chrome/chevron-down.svg").size(10).text_color(t.dim));
    return Popover.new(`pop-${kind}`).anchor("bottom_left").open(open)
      .on_open_change((on, cx) => { this.picker = on ? kind : this.picker === kind ? null : this.picker; if (on) this.menu = null; cx.notify(); })
      .trigger(trigger)
      .content(open ? this.pickerPanel(t, current, kind) : div());
  }

  // How full the context is, as the quota's bars draw it, and how much of the prompt the cache served.
  contextMeter(t, session) {
    if (typeof session.ctx !== "number") return h_flex().id("ctx").flex_none().gap(8).items_center().text_size(10.5).tooltip("Prompt cache hits")
      .child(div().text_color(t.dim).child("Cache")).child(div().text_color(t.foreground).font_medium().child(`${session.cache}%`));
    const used = Math.max(0, Math.min(100, session.ctx));
    const color = used >= 85 ? t.blocked : used >= 60 ? t.ansi3 ?? t.working : t.accent;
    const W = 56;
    return h_flex().id("ctx").flex_none().gap(8).items_center().text_size(10.5)
      .tooltip(`Context ${used}% used${typeof session.cache === "number" ? ` · prompt cache hit ${session.cache}%` : ""}`)
      .child(div().text_color(t.dim).child("Context"))
      .child(div().w(W).h(4).rounded(2).bg(t.border).overflow_hidden()
        .child(div().h_full().w(Math.round((W * used) / 100)).rounded(2).bg(color)))
      .child(div().text_color(color).font_medium().child(`${used}%`))
      .when(typeof session.cache === "number", (el) => el
        .child(div().w(1).h(10).bg(t.border))
        .child(div().text_color(t.dim).child("Cache"))
        .child(div().text_color(t.foreground).font_medium().child(`${session.cache}%`)));
  }

  sendButton(t, enabled) {
    return div().id("send").size(28).flex_none().rounded(14).flex().items_center().justify_center()
      .bg(t.solid ?? t.accent).text_color(t.solid_foreground ?? t.accent_foreground)
      .when(!enabled, el => el.opacity(0.4))
      .when(enabled, el => el.cursor_pointer().tooltip("Send (Enter)")
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click((_e, cx) => this.send(cx)))
      .child(div().text_size(14).font_bold().child("↑"));
  }

  stopButton(t, s) {
    const turn = s.turn;
    return h_flex().id("stop").h(28).px(10).gap(6).flex_none().rounded(14).items_center()
      .bg(t.hover).text_size(12).cursor_pointer().tooltip("Stop this turn and keep your draft")
      .on_click((_e, cx) => {
        if (this.s !== s || turn !== s.turn) return;
        if (s.server) this.serverAction(cx, s, { op: "stop", turn });
        else this.stop(cx, s.address);
      })
      .child(div().size(8).rounded(2).bg(t.foreground)).child("Stop");
  }

  recovery(t, s, hasDraft) {
    const first = s.failed[0];
    return h_flex().gap(10).items_center().text_size(12).text_color(t.blocked)
      .child(div().flex_1().min_w(0).truncate().tooltip(first.error).child(`Check delivery · ${first.error}`))
      .child(div().id("recover").flex_none().cursor_pointer().text_color(t.accent)
        .on_click((_e, cx) => {
          if (this.s !== s || s.failed[0] !== first) return;
          s.failed.shift();
          this.input.set_value([this.input.value(), first.text].filter(Boolean).join("\n"));
          s.attach.push(...first.attach);
          this.input.focus();
          cx.notify();
        }).child(hasDraft ? "Append to draft" : "Restore draft"));
  }

  approval(t, s) {
    const { id, detail, cwd, reason, choices } = s.request;
    const turn = s.turn;
    const choice = ({ id: decision, label }) => div().id("approval-" + decision).px(10).py(6).rounded(6)
      .bg(t.hover).cursor_pointer().on_click((_e, cx) => this.serverAction(cx, s, { op: "answer", id, decision, turn })).child(label);
    return v_flex().p(12).gap(8).rounded(10).border(1).border_color(t.blocked).text_size(12)
      .child(reason || `${s.agent.name} needs permission`)
      .when(Boolean(cwd), e => e.child(div().text_color(t.dim).child(cwd)))
      .when(Boolean(detail), e => e.child(div().max_h(160).overflow_y_scrollbar()
        .child(this.markdown(t, "approval-detail", fence(detail), 12))))
      .child(h_flex().gap(8).flex_wrap().children(choices.map(choice)));
  }

  empty(t, title, body) {
    return v_flex().flex_1().items_center().justify_center().gap(6).p(24)
      .child(div().text_size(15).font_medium().text_color(t.foreground).child(title))
      .when(Boolean(body), (el) => el.child(div().max_w(440).text_size(12.5).text_color(t.dim).text_center().child(body)));
  }

  render(cx) {
    if (!this.visible()) {
      this.focusedFor = null;
      return div().id("chat-hidden");
    }
    const t = theme();
    const { address, pane, space } = this.where();
    const s = address ? this.use(address) : null;
    const agent = agents().find((a) => a.address === address);
    const status = s?.server ? (s.error ? null : s.request ? "blocked" : s.turn ? "working" : "idle")
      : agent?.status ?? pane?.status ?? null;
    const working = status === "working";
    const blocked = status === "blocked";
    const mono = settings().font_family;
    const terminal = terminals().find((x) => x.address === address);
    const act = s?.server ? null : readActivity(terminal);
    const attention = act?.phase === "blocked" ? act.attention : null;
    const actText = act && act.phase !== "idle" ? summarizeActivity(act) : null;
    const isBlocked = blocked || Boolean(attention);
    // Shown again, or for another terminal: focus and sync immediately.
    const shown = s ?? null;
    if (shown !== this.focusedFor && !checking()) {
      this.focusedFor = shown;
      if (shown && s) {
        this.input.focus();
        this.poll(cx, s);
        this.pollGit(cx, s, space, pane);
      }
    }
    const kind = s?.kind ?? kindOf(agent?.app ?? pane?.app ?? pane?.program?.key);
    const claude = !s?.server && kind === "claude";
    // Others' model, effort and context come from their own transcript.
    const session = claude ? readSession(terminal) : { model: s?.settings?.model, effort: s?.settings?.effort, ctx: s?.usage?.ctx, cache: s?.usage?.cache };
    const current = {
      mode: s?.chosen?.mode ?? s?.mode ?? "default",
      model: s?.chosen?.model ?? MODELS.find((m) => m.name === session?.model)?.id ?? null,
      effort: s?.chosen?.effort ?? session?.effort ?? null,
    };
    const name = s?.server ? s.agent?.name ?? "Agent" : agent?.program?.name || pane?.program?.name || KIND_NAMES[kind] || "Agent";
    const tabName = space?.tabs?.find((c) => c.id === pane?.tab)?.name
      ?? spaces().flatMap((x) => x.tabs ?? []).find((c) => c.id === pane?.tab)?.name;

    // The conversation: messages, and runs of tool calls grouped once per revision.
    const rows = [];
    if (s) {
      const total = s.items.length + s.pending.length;
      const from = Math.max(0, total - s.shown);
      if (from > 0) rows.push(this.row("earlier", h_flex().justify_center()
        .child(div().id("earlier-btn").px(12).h(26).flex().items_center().rounded(13).border(1).border_color(t.border).text_size(11.5).text_color(t.muted)
          .cursor_pointer().hover((st) => st.bg(t.hover))
          .on_click((_e, cx) => { s.shown += SHOWN; s.rev = (s.rev ?? 0) + 1; cx.notify(); })
          .child(`Show ${Math.min(from, SHOWN)} earlier`))));
      if (!s.groupsCache || s.groupsCache.rev !== s.rev || s.groupsCache.shown !== s.shown) {
        const list = s.pending.length ? [...s.items, ...s.pending] : s.items;
        const shownList = from > 0 ? list.slice(from) : list;
        const groups = [];
        for (let i = 0; i < shownList.length; i++) {
          const it = shownList[i];
          if (it.k === "tool") {
            const tools = [it];
            while (shownList[i + 1]?.k === "tool") tools.push(shownList[++i]);
            groups.push({ k: "tools", id: tools[0].id, tools, last: i === shownList.length - 1 });
          } else {
            groups.push(it);
          }
        }
        s.groupsCache = { rev: s.rev, shown: s.shown, groups };
      }
      const groups = s.groupsCache.groups;
      for (let i = 0; i < groups.length; i++) {
        const g = groups[i];
        if (g.k === "tools") rows.push(this.row(`g-${g.id}`, this.toolGroup(t, `grp-${g.id}`, g.tools, pane?.cwd, working, mono, g.last)));
        else if (g.k === "user") rows.push(this.row(`r-${g.id}`, this.userBubble(t, g)));
        else if (g.k === "note") rows.push(this.row(`r-${g.id}`, h_flex().gap(8).items_start().px(10).py(6).rounded(8).bg(t.blocked + "14")
          .text_size(12).text_color(t.blocked).child(div().flex_none().child("⚠")).child(div().flex_1().min_w(0).child(g.text))));
        else rows.push(this.row(`r-${g.id}`, this.markdown(t, `am-${g.id}`, g.text)));
      }
      if (working) rows.push(this.row("working", h_flex().gap(8).items_center().text_size(12).text_color(t.muted)
        .child(div().text_color(t.working).frames(["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"], 80))
        .child(actText || (agent?.title && agent.title !== address && !address.endsWith(`/${agent.title}`) ? agent.title : "Working…"))));
      rows.push(div().id("chat-end").h(8).flex_none());
    }
    if (this.scrollDown) {
      this.scrollDown = false;
      this.scroll.scroll_to_item(rows.length - 1);
    }

    const header = h_flex().id("chat-head").h(40).flex_none().px(16).gap(10).items_center().border_b(1).border_color(t.border).text_size(12)
      .when(Boolean((agent?.program ?? pane?.program)?.icon), (el) => el.child(icon(agent?.program ?? pane?.program, 16, t.dim)))
      .child(div().flex_none().text_size(13).font_semibold().text_color(t.foreground).child(tabName && !/^\d+$/.test(tabName) ? tabName : name))
      .child(div().flex_none().max_w(320).truncate().text_color(t.dim).child(shortPath(pane?.cwd ?? "", null)))
      .when(Boolean(s?.git), (el) => el.child(h_flex().id("git").flex_none().gap(5).items_center().px(7).h(20).rounded(6).bg(t.hover).text_size(11)
        .tooltip(`${s.git.branch}${s.git.ahead ? ` · ${s.git.ahead} to push` : ""}${s.git.behind ? ` · ${s.git.behind} to pull` : ""} · ${s.git.dirty} changed file${s.git.dirty === 1 ? "" : "s"}`)
        .child(svg("mods/workspace-chrome/git-branch.svg").size(11).text_color(t.dim))
        .child(div().max_w(220).truncate().text_color(t.foreground).child(s.git.branch))
        .when(s.git.ahead > 0, (e) => e.child(div().text_color(t.accent).child(`↑${s.git.ahead}`)))
        .when(s.git.behind > 0, (e) => e.child(div().text_color(t.ansi3 ?? t.working).child(`↓${s.git.behind}`)))
        .when(s.git.dirty > 0, (e) => e.child(div().text_color(t.dim).child(`±${s.git.dirty}`)))))
      .child(div().flex_1())
      .when(Boolean(s?.agent), el => el.child(div().max_w(200).truncate().text_color(t.dim)
        .child(tabName && !/^\d+$/.test(tabName) ? `${name} · ${s.agent.protocol}` : s.agent.protocol)))
      .when(working, (el) => el.child(h_flex().gap(5).items_center().text_size(11).text_color(t.working)
        .child(svg("mods/workspace-chrome/spinner.svg").size(11).spin(900)).child("Working")))
      .when(blocked, (el) => el.child(div().flex_none().px(7).h(20).flex().items_center().rounded(6).bg(t.blocked + "26").text_size(10.5).font_semibold().text_color(t.blocked).child("Needs you")))
      .when(status === "done", (el) => el.child(h_flex().gap(5).items_center().text_size(11).text_color(t.done).child(div().size(7).rounded(4).bg(t.done)).child("Done")))
      .when(Boolean(address), (el) => el.child(div().flex_none().px(6).h(18).flex().items_center().rounded(5).bg(t.hover).text_size(10.5).text_color(t.dim).child(address)));

    const searching = s && !s.server && !s.path;
    const body = !address ? this.empty(t, "No chat for this tab", "Press Ctrl + ` on a tab running an agent.")
      : !terminal ? this.empty(t, "This terminal has ended", "Press Chat in the tab bar to go back.")
      : s?.server && !s.items.length && !s.pending.length && !working
        ? this.empty(t, s.error ? "Connection lost" : s.offset ? `Message ${name}` : "Connecting…", s.offset ? "Enter sends your message. Shift+Enter adds a line." : "")
      : searching ? this.empty(t, s.searched ? `No ${KIND_NAMES[kind] ?? "agent"} session found yet` : "Looking for the session…",
        s.searched ? (kind === "codex" ? "Press Ctrl + ` to check the terminal. Chat needs one open Codex conversation." : kind ? "Chat mode reads the agent's own session files on its machine. A new session shows up after its first message." : "Chat mode supports Claude Code, Codex, Copilot, Antigravity and OpenCode.") : "")
      : v_flex().flex_1().min_h(0).relative()
        .child(v_flex().id("chat-list").size_full().pt(20).pb(12).gap(14).overflow_y_scrollbar().track_scroll(this.scroll)
          .on_scroll_wheel((e, cx) => { if (e.delta.y > 0 && s.follow) { s.follow = false; s.unread = false; cx.notify(); } })
          .children(rows))
        .when(!s.follow, (el) => el.child(h_flex().absolute().bottom(12).left(0).right(0).justify_center()
          .child(div().id("latest").px(14).h(30).flex().items_center().gap(6).rounded(15).bg(t.popover).border(1).border_color(t.border)
            .text_size(12).text_color(t.foreground).cursor_pointer().hover((st) => st.bg(t.hover))
            .on_click((_e, cx) => { s.follow = true; this.scrollDown = true; cx.notify(); })
            .child(s.unread ? "↓ New activity" : "↓ Latest"))));

    const value = this.input.value();
    const disabled = isBlocked || Boolean(s?.server && (!s.actions?.includes("send") || s.sending || s.error));
    const canSend = Boolean(value.trim()) || Boolean(s?.attach?.length);
    this.lastCanSend = canSend;
    const modeName = MODES.find((m) => m.id === current.mode)?.name ?? "Ask before edits";
    const modelName = MODELS.find((m) => m.id === current.model)?.name ?? session?.model ?? "Model";
    const effortName = EFFORTS.find((e) => e.id === current.effort)?.name ?? "Effort";
    const composer = v_flex().id("composer").w_full().on_drop((e, cx) => { if (e.paths?.length) this.addFiles(e.paths, cx); }).rounded(16).border(1).border_color(blocked ? t.blocked + "66" : t.input ?? t.border).bg(t.surface ?? t.background)
      .when(Boolean(s?.attach?.length), (el) => el.child(h_flex().px(12).pt(10).gap(8).flex_wrap().children(s.attach.map((a, i) =>
        div().id(`att-${i}`).relative()
          .child(a.image ? this.thumb(t, `att-img-${i}`, a.image, 96, 72)
            : div().px(10).py(7).rounded(8).bg(t.hover).text_size(11.5).text_color(t.foreground).child(a.name))
          .child(div().id(`att-x-${i}`).absolute().top(-6).right(-6).size(18).rounded(9).bg(t.foreground).text_color(t.background)
            .flex().items_center().justify_center().text_size(11).cursor_pointer()
            .on_click((_e, cx) => { cx.stop_propagation(); s.attach.splice(i, 1); cx.notify(); }).child("×"))))))
      .child(div().id("composer-input").w_full().when(Boolean(this.menu), (el) => el.key_context("ShepChatMenu"))
        .on_action("shep_chat_up", (_e, cx) => this.moveMenu(-1, cx))
        .on_action("shep_chat_down", (_e, cx) => this.moveMenu(1, cx))
        .on_action("shep_chat_accept", (_e, cx) => this.accept(this.menu?.items?.[this.menu.sel], cx))
        .on_action("shep_chat_close", (_e, cx) => { this.menu = null; cx.notify(); })
        .child(Textarea.new(this.input).w_full().px(14).pt(12).pb(4).border_0().bg(t.surface ?? t.background).text_size(13.5).text_color(t.foreground)))
      .child(h_flex().px(8).pb(8).pt(2).gap(6).items_center()
        .child(div().id("attach").size(28).flex_none().rounded(14).flex().items_center().justify_center().text_size(17).text_color(t.muted)
          .cursor_pointer().hover((st) => st.bg(t.hover).text_color(t.foreground)).tooltip("Attach files or images (or drop them, or paste a screenshot)")
          .on_click((_e, cx) => cx.spawn(async (cx) => { const p = await pickFiles(); if (p.length) this.addFiles(p, cx); }))
          .child("+"))
        .when(claude, (el) => el
          .child(this.chip(t, "mode", modeName, current))
          .child(this.chip(t, "model", modelName, current))
          .child(this.chip(t, "effort", effortName, current)))
        .when(!claude, (el) => el.children([s?.settings?.mode, s?.settings?.model, s?.settings?.effort].filter(Boolean).map((v, i) =>
          div().id(`info-${i}`).h(26).px(9).flex().flex_none().items_center().rounded(13).border(1).border_color(t.border)
            .text_size(11.5).text_color(t.muted).child(String(v)))))
        .child(div().flex_1())
        .when(typeof session?.ctx === "number" || typeof session?.cache === "number", (el) => el.child(this.contextMeter(t, session)))
        .child(div().w(6).flex_none())
        .when(s?.server ? !s.error && s.actions?.includes("stop") : working, el => el.child(this.stopButton(t, s)))
        .child(this.sendButton(t, canSend && !disabled)));

    return v_flex()
      .id("chat")
      .size_full()
      .rounded(10)
      .overflow_hidden()
      .bg(t.background)
      .text_color(t.foreground)
      .on_drop((e, cx) => { if (e.paths?.length) this.addFiles(e.paths, cx); })
      .child(header)
      .child(body)
      .when(Boolean(s?.error), (el) => el.child(this.row("err", div().text_size(11).text_color(t.blocked).child(`${s.server ? name : "Transcript"}: ${s.error}`))))
      .when(Boolean(terminal), (el) => el.child(h_flex().id("bottom").w_full().flex_none().justify_center().px(24).pb(16).pt(6)
        .child(v_flex().w_full().max_w(WIDTH).gap(8)
          .when(Boolean(s?.server && working && canSend), c => c.child(div().text_size(12).text_color(t.muted)
            .child(`Send this draft when ${name} finishes.`)))
          .when(Boolean(s?.failed.length), c => c.child(this.recovery(t, s, canSend)))
          .when(Boolean(s?.request && !s.error), c => c.child(this.approval(t, s)))
          .when(isBlocked && !attention && !s?.server, c => c.child(div().text_size(12).text_color(t.blocked)
            .child("Answer the agent in the terminal with Ctrl + `. Your draft stays here.")))
          .when(isBlocked && Boolean(attention), (c) => c.child(this.promptCard(t, address, attention)))
          .when(Boolean(this.menu), (c) => c.child(this.menuPanel(t)))
          .child(composer))));
  }
}
