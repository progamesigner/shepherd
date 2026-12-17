// A read-only preview of one file: Markdown rendered, JSON as a tree, CSV and TSV as a table,
// pictures, PDF pages (macOS), everything else as syntax-colored code. It reloads when the file
// changes. A file on another machine can be downloaded here or opened with this machine's app.
//   Floating: openOverlay({ mod: "shepherd-preview", kind: "window", width: 1100, height: 760, props: { path, on } })
//   In a tab: run("tab.new", { mod: "shepherd-preview", name, props: { path, on, tab: true } })
// `path` is absolute on machine `on` (null: here). A floating copy shares what it shows and its
// overlay id as `shepherd.preview`, so the Files panel can make it follow its selection and close
// it (Esc there); Esc here closes it too. It has no `key`, so it opens centered every time.

import { View, div, image } from "gpui-kit";
import { v_flex, h_flex, Editor, EditorState, Popover, TextView } from "gpui-base";
import { readTextFile, watchFolder, exec, run, theme, settings, props, window, closeOverlay, setShared, shared, appHome, checking } from "herdr";
import * as fs from "fs/promises";
import { kind, ext, LANG, CONVERT, parseTable, parseJSON, jsonRows, jsonPaths, bytes } from "./parse.js";
import { base, dirOf, tilde, systemOpen, fail, bytesOf, cached, download, openHere } from "../../core/copy.js";

const MAX_TEXT = 2 * 1024 * 1024;
const MAX_IMAGE = 20 * 1024 * 1024;
const MAX_PDF = 50 * 1024 * 1024;
const PDF_PAGES = 50, PAGE_W = 1000;
// PDFKit through JXA renders pages to PNG (no install needed); prints each page's size in points.
const PDF_JXA = `ObjC.import("Quartz"); ObjC.import("AppKit");
function run([src, out, max, width]) {
  const doc = $.PDFDocument.alloc.initWithURL($.NSURL.fileURLWithPath(src));
  if (!doc || doc.isNil()) throw new Error("not a PDF");
  const sizes = [];
  for (let i = 0; i < Math.min(doc.pageCount, Number(max)); i++) {
    const page = doc.pageAtIndex(i), b = page.boundsForBox(0).size;
    const img = page.thumbnailOfSizeForBox($.NSMakeSize(Number(width), Number(width) * b.height / b.width), 0);
    $.NSBitmapImageRep.imageRepWithData(img.TIFFRepresentation).representationUsingTypeProperties(4, $())
      .writeToFileAtomically(out + "/" + (i + 1) + ".png", true);
    sizes.push([b.width, b.height]);
  }
  return JSON.stringify({ count: doc.pageCount, sizes });
}`;
const POLL_MS = 3000; // A remote file, whose folder can't be watched.
const SHARED = "shepherd.preview";

export default class Preview extends View {
  init(_props, cx) {
    this.views = {}; // kind -> "rendered" | "raw", kept per kind across files
    try { this.views = JSON.parse(localStorage.getItem("views") ?? "{}"); } catch {}
    this.open = new Set();
    this.handle = cx.focus_handle();
    this.load(cx);
    if (checking()) return;
    if (this.floating()) setShared(SHARED, { path: props()?.path, on: props()?.on ?? null, overlay: props().overlay });
    this.follow(cx);
  }

  floating() { return Boolean(props()?.overlay) && !props()?.tab; }

  async close() {
    this.code?.release();
    // The copy that replaced this one may have shared itself already.
    if (this.floating() && shared(SHARED)?.overlay === props().overlay) setShared(SHARED, null);
  }

  // Changes on disk: watch the folder here, look again every few seconds on another machine.
  follow(cx) {
    const { path, on } = props() ?? {};
    if (!path) return;
    if (on) {
      cx.timer.every(POLL_MS, (cx) => { if (window()?.visible !== false) this.load(cx, true); });
      return;
    }
    cx.spawn(async (cx) => {
      try {
        for (;;) {
          const changed = await watchFolder(dirOf(path));
          if (changed.some((p) => p === path || p === dirOf(path))) this.load(cx, true);
        }
      } catch {
        cx.timer.every(POLL_MS, (cx) => { if (window()?.visible !== false) this.load(cx, true); });
      }
    });
  }

  load(cx, quiet) {
    const { path, on } = props() ?? {};
    if (!path) { this.error = "No file"; return; }
    const k = kind(path);
    cx.spawn(async (cx) => {
      try {
        if (k === "image" || k === "pdf") {
          if (on && !(await this.changed(path, on, quiet))) return;
          await (k === "pdf" ? this.loadPdf(path, on, quiet) : this.loadImage(path, on, quiet));
          this.error = null;
        } else {
          const text = await readTextFile(path, { on: on ?? null });
          if (text === null) { this.error = "This file is no longer there"; return; }
          if (quiet && text === this.text) return;
          this.setText(path, text.length > MAX_TEXT ? text.slice(0, MAX_TEXT) : text, text.length > MAX_TEXT);
        }
      } catch (e) {
        this.error = e?.shown ? e.message : String(e?.message ?? e).includes("binary") ? "Binary file · no preview" : "Cannot read this file";
      } finally { cx.notify(); }
    });
  }

  setText(path, text, cut) {
    this.text = text; this.cut = cut; this.size = text.length;
    this.error = text.includes("\0") ? "Binary file · no preview" : null;
    if (this.error) return;
    const k = kind(path);
    if (k === "json") {
      const parsed = parseJSON(text);
      this.json = parsed;
      if (!this.opened && "value" in parsed) { this.open = jsonPaths(parsed.value, 1); this.opened = true; }
    }
    if (k === "csv" || k === "tsv") this.table = parseTable(text, k === "csv" ? "," : "\t");
    this.code?.release();
    const t = theme(), e = ext(path);
    this.code = EditorState.new({ language: k === "markdown" ? "markdown" : LANG[e] ?? (e || "txt"), readonly: true, value: text,
      font_family: settings()?.font_family,
      syntax: { keyword: t.ansi5, string: t.ansi2, comment: t.dim, function: t.ansi4, type: t.ansi3, number: t.ansi1, constant: t.ansi6,
        heading: t.ansi4, strong: t.foreground, emphasis: t.ansi3, code: t.ansi2, quote: t.dim, list: t.ansi5, link: t.ansi6 } });
  }

  // A remote picture or PDF is sent over again only when its checksum there changes.
  async changed(path, on, quiet) {
    const r = await exec("cksum", [path], { on, timeout: 10000 }).catch(() => null);
    if (r?.code !== 0) return true;
    const same = quiet && r.stdout === this.sum;
    this.sum = r.stdout;
    return !same;
  }

  async loadImage(path, on, quiet) {
    const data = await bytesOf(path, on, MAX_IMAGE);
    let rel = await cached(data, base(path));
    if (CONVERT.has(ext(path))) {
      if (window()?.platform !== "macos") throw fail("No preview for this kind of picture here");
      const png = `${rel}.png`;
      if (!(await fs.exists(`${appHome()}/${png}`))) {
        const r = await exec("sips", ["-s", "format", "png", `${appHome()}/${rel}`, "--out", `${appHome()}/${png}`], { timeout: 30000 });
        if (r.code !== 0) throw fail("Cannot read this picture");
      }
      rel = png;
    }
    if (quiet && rel === this.image) return;
    this.image = rel; this.size = data.length;
  }

  // Each page as a picture: rendered once per content, beside the cached PDF.
  async loadPdf(path, on, quiet) {
    if (window()?.platform !== "macos") throw fail("PDF preview needs macOS");
    const data = await bytesOf(path, on, MAX_PDF);
    const rel = await cached(data, "file.pdf"), dir = dirOf(rel), meta = `${appHome()}/${dir}/pages.json`;
    if (quiet && this.pdf?.rel === rel) return;
    if (!(await fs.exists(meta))) {
      const r = await exec("osascript", ["-l", "JavaScript", "-e", PDF_JXA, `${appHome()}/${rel}`, `${appHome()}/${dir}`, String(PDF_PAGES), String(PAGE_W * 2)], { timeout: 60000 });
      if (r.code !== 0) throw fail("Cannot read this PDF");
      await fs.writeFile(meta, r.stdout.trim());
    }
    const { count, sizes } = JSON.parse(await readTextFile(meta));
    this.pdf = { rel, count, pages: sizes.map(([w, h], i) => ({ src: `${dir}/${i + 1}.png`, h: Math.round(PAGE_W * h / w) })) };
    this.size = data.length;
  }

  view(k) { return this.views[k] ?? "rendered"; }
  setView(k, v) { this.views[k] = v; localStorage.setItem("views", JSON.stringify(this.views)); }

  toggleRow(path, cx) {
    this.open.has(path) ? this.open.delete(path) : this.open.add(path);
    cx.notify();
  }

  // The header's switch: Preview | Raw for Markdown, Tree | Raw for JSON, Table | Raw for tables.
  switcher(t, k) {
    const first = { markdown: "Preview", json: "Tree", csv: "Table", tsv: "Table" }[k];
    if (!first) return null;
    const pick = (id, label) => div().id(`pv-${id}`).h(24).px(10).flex().items_center().rounded(6).text_size(12).cursor_pointer()
      .when(this.view(k) === id, (el) => el.bg(t.selected ?? t.hover).text_color(t.foreground).font_medium())
      .when(this.view(k) !== id, (el) => el.text_color(t.muted).hover((s) => s.text_color(t.foreground)))
      .on_click((_e, cx) => { cx.stop_propagation(); this.setView(k, id); cx.notify(); })
      .child(label);
    return h_flex().p(2).gap(2).rounded(8).bg(t.surface).border_1().border_color(t.border)
      .child(pick("rendered", first)).child(pick("raw", "Raw"));
  }

  menu(t, path, on) {
    const item = (id, label, action) => div().id(`pv-m-${id}`).px(10).py(6).rounded(6).text_size(12).cursor_pointer()
      .hover((s) => s.bg(t.hover)).on_click((_e, cx) => { cx.stop_propagation(); this.menuOpen = false; action(cx); cx.notify(); }).child(label);
    const items = [];
    if (this.floating()) items.push(item("tab", "Open in a tab", () => {
      run("tab.new", { mod: "shepherd-preview", name: base(path), props: { path, on: on ?? null, tab: true } });
      closeOverlay(props().overlay);
    }));
    if (on) items.push(item("download", "Download", () => download(path, on)));
    items.push(item("app", "Open with default app", () => openHere(path, on)));
    if (!on) items.push(item("reveal", "Reveal in folder", () => systemOpen(path, true)));
    items.push(item("copy", "Copy path", (cx) => cx.write_to_clipboard(path)));
    return Popover.new("pv-menu").anchor("top_right").open(Boolean(this.menuOpen)).on_open_change((open, cx) => { this.menuOpen = open; cx.notify(); })
      .trigger(div().id("pv-more").size(26).flex().items_center().justify_center().rounded(6).text_color(t.muted).cursor_pointer()
        .hover((s) => s.bg(t.hover).text_color(t.foreground)).child("⋯"))
      .content(v_flex().mt(4).w(200).p(4).rounded(8).bg(t.popover).border_1().border_color(t.border).shadow_md().children(items));
  }

  jsonTree(t, mono) {
    if (!this.json || !("value" in this.json)) return div().p(14).text_color(t.ansi1).child(`Not valid JSON: ${this.json?.error ?? ""}`);
    const rows = jsonRows(this.json.value, this.open);
    const scalar = (r) => r.kind === "string" ? [JSON.stringify(r.value), t.ansi2] : r.kind === "number" ? [String(r.value), t.ansi1]
      : r.kind === "boolean" || r.kind === "null" ? [String(r.value), t.ansi5] : null;
    return v_flex().id("pv-json").flex_1().min_h(0).overflow_y_scrollbar().px(14).py(10).font_family(mono).text_size(12.5)
      .children(rows.map((r) => {
        const leaf = scalar(r), count = r.kind === "array" ? `[ ${r.size} item${r.size === 1 ? "" : "s"} ]` : `{ ${r.size} key${r.size === 1 ? "" : "s"} }`;
        return h_flex().id(`pv-j-${r.path}`).h(22).flex_none().pl(r.depth * 18).gap(6).items_center().rounded(4)
          .when(!leaf, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => this.toggleRow(r.path, cx)))
          .child(div().w(10).flex_none().text_size(10).text_color(t.dim).child(leaf ? "" : r.open ? "▾" : "▸"))
          .when(r.key !== null, (el) => el.child(div().flex_none().text_color(typeof r.key === "number" ? t.dim : t.ansi4)
            .child(typeof r.key === "number" ? `${r.key}:` : `${JSON.stringify(r.key)}:`)))
          .child(leaf ? div().min_w(0).truncate().text_color(leaf[1]).child(leaf[0]) : div().text_color(t.dim).child(count));
      }))
      .when(rows.length >= 5000, (el) => el.child(div().py(8).text_color(t.dim).child("Showing the first 5,000 rows")));
  }

  tableView(t, mono) {
    const { rows, truncated } = this.table ?? { rows: [] };
    if (!rows.length) return div().p(14).text_color(t.dim).child("Empty table");
    const cols = Math.max(...rows.map((r) => r.length));
    const widths = Array.from({ length: cols }, (_, c) => Math.min(320, Math.max(48, 16 + 7.5 * Math.max(...rows.slice(0, 200).map((r) => (r[c] ?? "").length)))));
    const line = (r, i, head) => h_flex().id(`pv-r-${i}`).flex_none().h(26).items_center().border_b_1().border_color(t.border)
      .when(head, (el) => el.bg(t.surface).font_semibold())
      .children(widths.map((w, c) => div().w(w).flex_none().px(8).truncate().when(!head, (el) => el.text_color(c ? t.foreground : t.muted)).child((r[c] ?? "").replace(/\r?\n/g, " ↵ "))));
    const total = widths.reduce((a, b) => a + b, 0);
    return div().id("pv-table-x").flex_1().min_h(0).overflow_x_scrollbar().text_size(12.5).font_family(mono)
      .child(v_flex().w(total).h_full()
        .child(line(rows[0], 0, true))
        .child(v_flex().id("pv-table-y").flex_1().min_h(0).overflow_y_scrollbar()
          .children(rows.slice(1).map((r, i) => line(r, i + 1, false)))
          .when(truncated, (el) => el.child(div().p(8).text_color(t.dim).child("Showing the first 5,000 rows")))));
  }

  body(t, k) {
    const mono = settings()?.font_family;
    const { path, on } = props();
    const action = (id, label, f) => div().id(id).h(28).px(12).flex().items_center().rounded(6).text_size(12).cursor_pointer()
      .border_1().border_color(t.border).hover((s) => s.bg(t.hover)).on_click((_e, cx) => { cx.stop_propagation(); f(); }).child(label);
    if (this.error) return v_flex().p(16).gap(12).items_start().child(div().text_color(t.dim).child(this.error))
      .child(h_flex().gap(8)
        .when(Boolean(on), (el) => el.child(action("pv-download", "Download", () => download(path, on))))
        .child(action("pv-open", "Open with default app", () => openHere(path, on))));
    if (k === "image") return this.image
      ? div().flex_1().min_h(0).w_full().p(16).child(image(this.image).size_full()) // GPUI fits it inside, keeping its shape
      : div().p(16).text_color(t.dim).child("Loading…");
    if (k === "pdf") return this.pdf
      ? v_flex().id("pv-pdf").flex_1().min_h(0).overflow_y_scrollbar().items_center().py(16).gap(12)
        .children(this.pdf.pages.map((p, i) => div().id(`pv-page-${i}`).flex_none().w(PAGE_W).h(p.h).bg("#ffffff").shadow_md().child(image(p.src).size_full())))
        .when(this.pdf.count > this.pdf.pages.length, (el) => el.child(div().text_color(t.dim)
          .child(`Showing the first ${this.pdf.pages.length} of ${this.pdf.count} pages · open with the default app for the rest`)))
      : div().p(16).text_color(t.dim).child("Loading…");
    if (this.text === undefined) return div().p(16).text_color(t.dim).child("Loading…");
    const raw = this.view(k) === "raw" || k === "code";
    if (raw) return Editor.new(this.code).font_family(mono).text_size(settings()?.font_size ?? 13).flex_1().min_h(0);
    if (k === "markdown") return div().id("pv-md").flex_1().min_h(0).overflow_y_scrollbar().px(28).py(18)
      .child(TextView.markdown("pv-md-text", this.text).raw_html(false).selectable(true));
    if (k === "json") return this.jsonTree(t, mono);
    return this.tableView(t, mono);
  }

  render(cx) {
    const t = theme();
    const { path, on } = props() ?? {};
    if (!path) return div().p(16).text_color(t.dim).child("No file");
    const k = kind(path), floating = this.floating();
    const json = k === "json" && this.view(k) === "rendered" && this.json && "value" in this.json;
    const button = (id, label, tip, action) => div().id(id).size(26).flex().items_center().justify_center().rounded(6).text_color(t.muted).cursor_pointer()
      .hover((s) => s.bg(t.hover).text_color(t.foreground)).tooltip(tip).on_click((_e, cx) => { cx.stop_propagation(); action(cx); }).child(label);
    return v_flex().id("pv").size_full().min_h(0).bg(t.background).text_color(t.foreground).text_size(13)
      .track_focus(this.handle).on_mouse_down("left", () => this.handle.focus())
      .on_key_down((e) => { if (e.key === "escape" && floating) closeOverlay(props().overlay); })
      .when(floating, (el) => el.rounded(10).border_1().border_color(t.border).overflow_hidden())
      .child(h_flex().h(42).flex_none().px(14).gap(10).items_center().border_b_1().border_color(t.border)
        .child(div().flex_none().font_semibold().child(base(path)))
        .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.dim)
          .child([on ? `${on}:` : "", tilde(dirOf(path)), this.size ? `  ${bytes(this.size)}` : "", this.cut ? " (first 2 MB)" : ""].join("")))
        .when(json, (el) => el.child(button("pv-fold", "⇕", this.open.size > 1 ? "Fold all" : "Unfold all", (cx) => {
          this.open = this.open.size > 1 ? new Set([""]) : jsonPaths(this.json.value); cx.notify(); })))
        .when(Boolean(this.switcher(t, k)), (el) => el.child(this.switcher(t, k)))
        .child(this.menu(t, path, on))
        .when(floating, (el) => el.child(button("pv-close", "×", "Close", () => closeOverlay(props().overlay)))))
      .child(this.body(t, k));
  }
}
