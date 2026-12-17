// Cross-platform path, machine address, and system-open helpers.
// Pure ESM with no host imports.

export const machineOf = address =>
  (typeof address === "string" && address.includes("/") ? address.slice(0, address.indexOf("/")) : "");

export const localId = address =>
  (typeof address === "string" && address.includes("/") ? address.slice(address.indexOf("/") + 1) : address ?? "");

export const base = p => (typeof p === "string" ? p.split(/[\\/]/).pop() ?? p : "");

export const dirOf = p => (typeof p === "string" ? p.replace(/[\\/][^\\/]*$/, "") || "/" : "/");

// Shorten a path under its machine's home directory.
export function folder(cwd, homeDir) {
  if (!cwd) return "";
  if (!homeDir) return cwd;
  if (/^[A-Za-z]:[\\/]/.test(homeDir)) {
    const path = cwd.replaceAll("\\", "/"), h = homeDir.replaceAll("\\", "/");
    return path === h ? "~" : path.startsWith(h + "/") ? "~" + path.slice(h.length) : cwd;
  }
  return cwd === homeDir ? "~" : cwd.startsWith(homeDir + "/") ? "~" + cwd.slice(homeDir.length) : cwd;
}

export function pathLabel(path, homeDir) {
  if (!path) return "";
  const clean = path.replace(/[\\/]+$/, "");
  if (homeDir && clean === homeDir.replace(/[\\/]+$/, "")) return "~";
  return clean.split(/[\\/]/).at(-1) || path;
}

export function shortPath(path, cwd, homeDir) {
  if (typeof path !== "string") return "";
  if (cwd && path.startsWith(cwd + "/")) return path.slice(cwd.length + 1);
  return folder(path.replace(/^\/(home|Users)\/[^/]+(?=\/)/, "~"), homeDir);
}

export function openCommand(platform, target, reveal = false) {
  if (platform === "macos") return ["open", reveal ? ["-R", target] : [target]];
  if (platform === "windows") return ["explorer.exe", reveal ? [`/select,${target}`] : [target]];
  return ["xdg-open", [reveal ? dirOf(target) : target]];
}

export function openWithHost(exec, platform, target, reveal = false) {
  const [cmd, args] = openCommand(platform, target, reveal);
  return exec(cmd, args).catch(() => {});
}
