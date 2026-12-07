// What the preview reads a file as, and the parsing it needs; no host imports, so tests run in node.

const IMAGE = new Set(["png", "jpg", "jpeg", "gif", "webp", "bmp", "ico", "svg"]);
// Pictures GPUI can't decode: macOS's sips turns them into PNG first.
export const CONVERT = new Set(["heic", "heif", "avif", "tif", "tiff", "psd", "jp2"]);
export const LANG = { ts: "js", tsx: "js", mts: "js", cts: "js", jsx: "js", mjs: "js", cjs: "js", toml: "yaml", yml: "yaml", jsonc: "json", svelte: "html", vue: "html", htm: "html" };

export const ext = (path) => {
  const name = path.split(/[\\/]/).pop() ?? "";
  return name.includes(".") ? name.split(".").pop().toLowerCase() : "";
};

// "markdown" | "json" | "csv" | "tsv" | "image" | "pdf" | "code"
export function kind(path) {
  const e = ext(path);
  if (e === "md" || e === "markdown" || e === "mdx") return "markdown";
  if (e === "json" || e === "jsonc" || e === "geojson" || e === "webmanifest") return "json";
  if (e === "csv") return "csv";
  if (e === "tsv") return "tsv";
  if (IMAGE.has(e) || CONVERT.has(e)) return "image";
  if (e === "pdf") return "pdf";
  return "code";
}

// RFC 4180-ish: quoted fields may hold the separator, newlines and doubled quotes.
export function parseTable(text, sep, limit = 5000) {
  const rows = [];
  let row = [], field = "", quoted = false, i = 0;
  while (i < text.length && rows.length < limit) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i += 2; continue; }
      if (c === '"') { quoted = false; i++; continue; }
      field += c; i++; continue;
    }
    if (c === '"' && field === "") { quoted = true; i++; continue; }
    if (c === sep) { row.push(field); field = ""; i++; continue; }
    if (c === "\r" || c === "\n") {
      row.push(field); field = "";
      rows.push(row); row = [];
      i += c === "\r" && text[i + 1] === "\n" ? 2 : 1;
      continue;
    }
    field += c; i++;
  }
  if (field !== "" || row.length) { row.push(field); rows.push(row); }
  return { rows, truncated: i < text.length };
}

// JSON with comments and trailing commas (tsconfig, VS Code settings) parses too.
export function parseJSON(text) {
  try { return { value: JSON.parse(text) }; } catch {}
  let out = "", i = 0, inString = false;
  while (i < text.length) {
    const c = text[i];
    if (inString) {
      out += c;
      if (c === "\\") { out += text[i + 1] ?? ""; i += 2; continue; }
      if (c === '"') inString = false;
      i++; continue;
    }
    if (c === '"') { inString = true; out += c; i++; continue; }
    if (c === "/" && text[i + 1] === "/") { while (i < text.length && text[i] !== "\n") i++; continue; }
    if (c === "/" && text[i + 1] === "*") { i = text.indexOf("*/", i + 2); i = i < 0 ? text.length : i + 2; continue; }
    out += c; i++;
  }
  try { return { value: JSON.parse(out.replace(/,(\s*[}\]])/g, "$1")) }; } catch (e) { return { error: String(e.message ?? e) }; }
}

// The rows of a JSON tree: one per key, opened ones followed by their children.
// `open`: a Set of row paths ("" is the root); each row { path, depth, key, value, kind, size, open }.
export function jsonRows(value, open, limit = 5000) {
  const rows = [];
  const walk = (key, v, path, depth) => {
    if (rows.length >= limit) return;
    const isArray = Array.isArray(v), isObject = v !== null && typeof v === "object";
    const size = isObject ? (isArray ? v.length : Object.keys(v).length) : 0;
    const isOpen = isObject && open.has(path);
    rows.push({ path, depth, key, value: v, kind: isArray ? "array" : isObject ? "object" : v === null ? "null" : typeof v, size, open: isOpen });
    if (!isOpen) return;
    if (isArray) v.forEach((x, i) => walk(i, x, `${path}/${i}`, depth + 1));
    else for (const [k, x] of Object.entries(v)) walk(k, x, `${path}/${encodeURIComponent(k)}`, depth + 1);
  };
  walk(null, value, "", 0);
  return rows;
}

// Paths of every object and array down to `depth` (Infinity: all), for opening a tree that far.
export function jsonPaths(value, depth = Infinity) {
  const out = new Set();
  const walk = (v, path, d) => {
    if (v === null || typeof v !== "object" || d > depth) return;
    out.add(path);
    if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${path}/${i}`, d + 1));
    else for (const [k, x] of Object.entries(v)) walk(x, `${path}/${encodeURIComponent(k)}`, d + 1);
  };
  walk(value, "", 0);
  return out;
}

export function bytes(n) {
  if (!Number.isFinite(n)) return "";
  return n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`;
}
