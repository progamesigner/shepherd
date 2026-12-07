// Git's answers for the Files panel, parsed; no host imports, so tests run in node.
// Paths are relative to the repo's top, with "/" between folders.

// `git status --porcelain=v1 -z --branch --no-renames --untracked-files=normal --ignored=matching`
// -> { branch, upstream, ahead, behind, files: Map(path -> "M"|"A"|"D"|"U"|"?"), untracked: Set(folder), ignored: Set(path) }
export function parseStatus(stdout) {
  const out = { branch: null, upstream: null, ahead: 0, behind: 0, files: new Map(), untracked: new Set(), ignored: new Set() };
  for (const entry of stdout.split("\0")) {
    if (!entry) continue;
    if (entry.startsWith("## ")) {
      const head = entry.slice(3);
      const m = /^(?:No commits yet on |Initial commit on )?(.+?)(?:\.\.\.(\S+))?(?: \[(.+)\])?$/.exec(head);
      if (m) {
        out.branch = m[1] === "HEAD (no branch)" ? null : m[1];
        out.upstream = m[2] ?? null;
        out.ahead = Number(/ahead (\d+)/.exec(m[3] ?? "")?.[1] ?? 0);
        out.behind = Number(/behind (\d+)/.exec(m[3] ?? "")?.[1] ?? 0);
      }
      continue;
    }
    const xy = entry.slice(0, 2), path = entry.slice(3);
    const dir = path.endsWith("/"), clean = dir ? path.slice(0, -1) : path;
    if (xy === "!!") { out.ignored.add(clean); continue; }
    if (xy === "??") { if (dir) out.untracked.add(clean); else out.files.set(clean, "?"); continue; }
    out.files.set(clean, xy.includes("U") || xy === "AA" || xy === "DD" ? "U" : xy.includes("D") ? "D" : xy.includes("A") ? "A" : "M");
  }
  return out;
}

// `git diff --numstat -z HEAD` -> Map(path -> { add, del }); binary files have null counts.
export function parseNumstat(stdout) {
  const out = new Map();
  for (const entry of stdout.split("\0")) {
    const m = /^(-|\d+)\t(-|\d+)\t(.+)$/s.exec(entry.replace(/^\n/, ""));
    if (!m) continue;
    out.set(m[3], { add: m[1] === "-" ? null : Number(m[1]), del: m[2] === "-" ? null : Number(m[2]) });
  }
  return out;
}

const parents = (path) => {
  const out = [""];
  const parts = path.split("/");
  for (let i = 1; i < parts.length; i++) out.push(parts.slice(0, i).join("/"));
  return out;
};
const within = (set, path) => set.has(path) || parents(path).some((p) => p && set.has(p));

// A path's mark: its own, else "?" inside an untracked folder; null when clean.
export function markOf(status, path) {
  if (!status) return null;
  return status.files.get(path) ?? (status.untracked.has(path) || within(status.untracked, path) ? "?" : null);
}
export const ignoredOf = (status, path) => Boolean(status) && within(status.ignored, path);

// For every folder holding changes ("" is the top): how many new, modified and deleted paths, and lines.
export function folderStats(status, lines) {
  const out = new Map();
  const add = (path, kind) => {
    const n = lines?.get(path);
    for (const p of parents(path)) {
      const s = out.get(p) ?? out.set(p, { new: 0, modified: 0, deleted: 0, add: 0, del: 0 }).get(p);
      s[kind]++;
      s.add += n?.add ?? 0;
      s.del += n?.del ?? 0;
    }
  };
  for (const [path, mark] of status?.files ?? []) add(path, mark === "?" || mark === "A" ? "new" : mark === "D" ? "deleted" : "modified");
  for (const path of status?.untracked ?? []) add(path, "new");
  return out;
}

// What `git status` lists, as a tree: Map(folder -> [{ name, dir }]), folders first, by name.
// `items`: [{ path, dir }]; an item's folders appear as folders.
export function virtualTree(items) {
  const out = new Map();
  const put = (folder, name, dir) => {
    const list = out.get(folder) ?? out.set(folder, []).get(folder);
    const had = list.find((e) => e.name === name);
    if (had) had.dir ||= dir; else list.push({ name, dir });
  };
  for (const { path, dir } of items) {
    const parts = path.split("/");
    for (let i = 0; i < parts.length; i++) put(parts.slice(0, i).join("/"), parts[i], dir || i < parts.length - 1);
  }
  for (const list of out.values()) list.sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name));
  return out;
}

// The changed paths, in `git status` order, at most `limit`.
export function changedItems(status, limit = 2000) {
  const items = [...(status?.files.keys() ?? [])].map((path) => ({ path, dir: false }))
    .concat([...(status?.untracked ?? [])].map((path) => ({ path, dir: true })));
  return { items: items.slice(0, limit), truncated: items.length > limit };
}

// Paths whose name (else whole path) holds every word of `query`, name matches first.
export function search(paths, query, limit = 500) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return { items: [], truncated: false };
  const byName = [], byPath = [];
  for (const path of paths) {
    const low = path.toLowerCase(), name = low.slice(low.lastIndexOf("/") + 1);
    if (words.every((w) => name.includes(w))) byName.push(path);
    else if (words.every((w) => low.includes(w))) byPath.push(path);
  }
  const all = byName.concat(byPath);
  return { items: all.slice(0, limit).map((path) => ({ path, dir: false })), truncated: all.length > limit, first: new Set(byName) };
}
