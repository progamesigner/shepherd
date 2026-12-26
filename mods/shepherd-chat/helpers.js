// Helper utilities for shepherd-chat: image dimensions, attachments, macOS pickers, and code fences.

import { openWithHost } from "../../core/platform.js";
import { exec, window } from "herdr";

export function hash(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36);
}

export function imageSize(b) {
  try {
    if (b.length > 24 && b[0] === 0x89 && b[1] === 0x50) return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
    if (b.length > 10 && b.toString("ascii", 0, 3) === "GIF") return { w: b.readUInt16LE(6), h: b.readUInt16LE(8) };
    if (b.length > 30 && b.toString("ascii", 0, 4) === "RIFF" && b.toString("ascii", 8, 12) === "WEBP") {
      const k = b.toString("ascii", 12, 16);
      if (k === "VP8 ") return { w: b.readUInt16LE(26) & 0x3fff, h: b.readUInt16LE(28) & 0x3fff };
      if (k === "VP8L") { const v = b.readUInt32LE(21); return { w: (v & 0x3fff) + 1, h: ((v >> 14) & 0x3fff) + 1 }; }
      if (k === "VP8X") return { w: b.readUIntLE(24, 3) + 1, h: b.readUIntLE(27, 3) + 1 };
    }
    if (b[0] === 0xff && b[1] === 0xd8) {
      let i = 2;
      while (i + 9 < b.length) {
        if (b[i] !== 0xff) { i++; continue; }
        const m = b[i + 1];
        if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return { w: b.readUInt16BE(i + 7), h: b.readUInt16BE(i + 5) };
        i += 2 + b.readUInt16BE(i + 2);
      }
    }
  } catch {}
  return null;
}

export const openThing = target => openWithHost(exec, window()?.platform, target, false);

const WIN_PASTE = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Windows.Forms
if ([Windows.Forms.Clipboard]::ContainsFileDropList()) {
  [Windows.Forms.Clipboard]::GetFileDropList() | ForEach-Object { $_ }
} elseif ([Windows.Forms.Clipboard]::ContainsImage()) {
  $image = [Windows.Forms.Clipboard]::GetImage()
  try { $image.Save($dest, [Drawing.Imaging.ImageFormat]::Png); $dest }
  finally { $image.Dispose() }
}
`;

const LINUX_PASTE = String.raw`
read_clip() {
  if [ -n "$WAYLAND_DISPLAY" ] && command -v wl-paste >/dev/null; then
    wl-paste --no-newline --type "$1"
  elif command -v xclip >/dev/null; then
    xclip -selection clipboard -out -target "$1"
  else
    echo "Install wl-clipboard or xclip to paste images." >&2
    exit 2
  fi
}
if read_clip image/png > "$1" && [ -s "$1" ]; then
  printf '%s\n' "$1"
elif read_clip image/jpeg > "$1.jpg" && [ -s "$1.jpg" ]; then
  printf '%s.jpg\n' "$1"
else
  read_clip text/uri-list
fi
`;

export async function pasteFiles(path) {
  const platform = window()?.platform;
  if (platform === "windows") {
    const script = "$dest = '" + path.replaceAll("'", "''") + "'\n" + WIN_PASTE;
    const r = await exec("powershell.exe", ["-NoProfile", "-NonInteractive", "-STA", "-Command", script]);
    if (r.code !== 0) throw Error("Windows could not read the clipboard. Try copying the image again.");
    return r.stdout.split(/\r?\n/).filter(Boolean);
  }
  if (platform === "linux") {
    const r = await exec("sh", ["-c", LINUX_PASTE, "sh", path]);
    if (r.code === 2) throw Error("Install wl-clipboard or xclip to paste images.");
    if (r.code !== 0) return [];
    return r.stdout.split(/\r?\n/).flatMap(line => {
      if (line === path || line === path + ".jpg") return [line];
      return line.startsWith("file:///") ? [decodeURIComponent(line.slice(7))] : [];
    });
  }
  const img = await exec("osascript", ["-e", "on run argv", "-e", "set png to the clipboard as «class PNGf»",
    "-e", "set f to open for access (POSIX file (item 1 of argv)) with write permission",
    "-e", "write png to f", "-e", "close access f", "-e", "end run", path]);
  if (img.code === 0) return [path];
  const files = await exec("osascript", ["-e", 'set out to ""', "-e", "try",
    "-e", "repeat with f in (the clipboard as list)", "-e", "try",
    "-e", "set out to out & POSIX path of (f as «class furl») & linefeed", "-e", "end try", "-e", "end repeat",
    "-e", "end try", "-e", 'if out is "" then set out to POSIX path of (the clipboard as «class furl»)', "-e", "return out"]);
  return files.code === 0 ? files.stdout.split("\n").filter(Boolean) : [];
}

export function fence(text, lang = "") {
  const ticks = Math.max(3, ...[...text.matchAll(/`{3,}/g)].map(m => m[0].length + 1));
  return `${"`".repeat(ticks)}${lang}\n${text}\n${"`".repeat(ticks)}`;
}
