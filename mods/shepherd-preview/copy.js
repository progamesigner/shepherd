// Files from another machine, here: their bytes, a cached copy, a download to this machine's
// Downloads, or opening one with this machine's app. Mods can't import across folders, so
// shepherd-project/copy.js is a byte-identical copy for the Files panel.

import { exec, window, appHome, home, notify } from "herdr";
import { Buffer } from "buffer";
import { createHash } from "crypto";
import * as fs from "fs/promises";

const MAX_COPY = 200 * 1024 * 1024;
const mb = (n) => `${Math.round(n / 1024 / 1024)} MB`;
const CACHE = "mods/shepherd-preview/.cache";

export const base = (p) => p.split(/[\\/]/).pop() ?? p;
export const dirOf = (p) => p.replace(/[\\/][^\\/]*$/, "") || "/";
export function tilde(p) {
  const h = home();
  return p === h ? "~" : p.startsWith(h + "/") ? "~" + p.slice(h.length) : p;
}

// Opens it with the system's handler: here only, where the window is.
export function systemOpen(path, reveal) {
  const platform = window()?.platform;
  if (platform === "macos") return exec("open", reveal ? ["-R", path] : [path]).catch(() => {});
  if (platform === "windows") return exec("explorer.exe", reveal ? [`/select,${path}`] : [path]).catch(() => {});
  return exec("xdg-open", [reveal ? dirOf(path) : path]).catch(() => {});
}

// An error whose message is meant for the person.
export const fail = (message) => Object.assign(new Error(message), { shown: true });

// The file's bytes, here: read directly, or sent over from machine `on` as base64.
export async function bytesOf(path, on, max) {
  let data;
  if (!on) data = await fs.readFile(path);
  else {
    const r = await exec("sh", ["-c", 'test $(wc -c < "$1") -le "$2" && base64 < "$1"', "preview", path, String(max)], { on, timeout: 60000 })
      .catch(() => exec("powershell", ["-NoProfile", "-Command", `[Convert]::ToBase64String([IO.File]::ReadAllBytes('${path.replace(/'/g, "''")}'))`], { on, timeout: 60000 }));
    if (r.code !== 0) throw fail(`Cannot read this file, or it is over ${mb(max)}`);
    data = Buffer.from(r.stdout.replace(/\s+/g, ""), "base64");
  }
  if (data.length > max) throw fail(`This file is over ${mb(max)}`);
  return data;
}

// A copy in the cache (pictures only show from the app's own folder), kept by content under its
// own name; its path relative to appHome.
export async function cached(data, name) {
  const dir = `${CACHE}/${createHash("sha256").update(data).digest("hex").slice(0, 20)}`;
  await fs.mkdir(`${appHome()}/${dir}`, { recursive: true });
  if (!(await fs.exists(`${appHome()}/${dir}/${name}`))) await fs.writeFile(`${appHome()}/${dir}/${name}`, data);
  return `${dir}/${name}`;
}

// Saves a copy of a file on machine `on` in this machine's Downloads, under a free name.
export async function download(path, on) {
  const dir = `${home()}/Downloads`, name = base(path), dot = name.lastIndexOf(".");
  const stem = dot > 0 ? name.slice(0, dot) : name, tail = dot > 0 ? name.slice(dot) : "";
  try {
    const data = await bytesOf(path, on, MAX_COPY);
    let dest = `${dir}/${name}`;
    for (let i = 1; await fs.exists(dest); i++) dest = `${dir}/${stem} (${i})${tail}`;
    await fs.mkdir(`${appHome()}/${CACHE}`, { recursive: true });
    const tmp = `${appHome()}/${CACHE}/download.tmp`;
    await fs.writeFile(tmp, data); // fs writes only under appHome: the move puts it in Downloads
    const r = window()?.platform === "windows"
      ? await exec("powershell", ["-NoProfile", "-Command", "Move-Item -Force -LiteralPath $args[0] -Destination $args[1]", tmp, dest])
      : await exec("mv", [tmp, dest]);
    if (r.code !== 0) throw fail("Cannot write to Downloads");
    notify({ title: `Downloaded ${base(dest)}`, body: tilde(dest), level: "success" });
  } catch (e) {
    notify({ title: `Cannot download ${name}`, body: e?.shown ? e.message : String(e?.message ?? e), level: "error" });
  }
}

// Opens it with this machine's app; a file on another machine is copied here first.
export async function openHere(path, on) {
  if (!on) return systemOpen(path, false);
  try { await systemOpen(`${appHome()}/${await cached(await bytesOf(path, on, MAX_COPY), base(path))}`, false); }
  catch (e) { notify({ title: `Cannot open ${base(path)}`, body: e?.shown ? e.message : "", level: "error" }); }
}
