// Local and remote file transfer, caching, and system open helpers.

import { base, dirOf, folder, openWithHost } from "./platform.js";
import { exec, window, appHome, home, notify } from "herdr";
import { Buffer } from "buffer";
import { createHash } from "crypto";
import * as fs from "fs/promises";

const MAX_COPY = 200 * 1024 * 1024;
const mb = n => `${Math.round(n / 1024 / 1024)} MB`;
const CACHE = "mods/shepherd-preview/.cache";

export { base, dirOf };
export const tilde = p => folder(p, home());
export const systemOpen = (path, reveal) => openWithHost(exec, window()?.platform, path, reveal);
export const fail = message => Object.assign(new Error(message), { shown: true });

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

export async function cached(data, name) {
  const dir = `${CACHE}/${createHash("sha256").update(data).digest("hex").slice(0, 20)}`;
  await fs.mkdir(`${appHome()}/${dir}`, { recursive: true });
  if (!(await fs.exists(`${appHome()}/${dir}/${name}`))) await fs.writeFile(`${appHome()}/${dir}/${name}`, data);
  return `${dir}/${name}`;
}

export async function download(path, on) {
  const dir = `${home()}/Downloads`, name = base(path), dot = name.lastIndexOf(".");
  const stem = dot > 0 ? name.slice(0, dot) : name, tail = dot > 0 ? name.slice(dot) : "";
  try {
    const data = await bytesOf(path, on, MAX_COPY);
    let dest = `${dir}/${name}`;
    for (let i = 1; await fs.exists(dest); i++) dest = `${dir}/${stem} (${i})${tail}`;
    await fs.mkdir(`${appHome()}/${CACHE}`, { recursive: true });
    const tmp = `${appHome()}/${CACHE}/download.tmp`;
    await fs.writeFile(tmp, data);
    const r = window()?.platform === "windows"
      ? await exec("powershell", ["-NoProfile", "-Command", "Move-Item -Force -LiteralPath $args[0] -Destination $args[1]", tmp, dest])
      : await exec("mv", [tmp, dest]);
    if (r.code !== 0) throw fail("Cannot write to Downloads");
    notify({ title: `Downloaded ${base(dest)}`, body: tilde(dest), level: "success" });
  } catch (e) {
    notify({ title: `Cannot download ${name}`, body: e?.shown ? e.message : String(e?.message ?? e), level: "error" });
  }
}

export async function openHere(path, on) {
  if (!on) return systemOpen(path, false);
  try {
    await systemOpen(`${appHome()}/${await cached(await bytesOf(path, on, MAX_COPY), base(path))}`, false);
  } catch (e) {
    notify({ title: `Cannot open ${base(path)}`, body: e?.shown ? e.message : "", level: "error" });
  }
}
