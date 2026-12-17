// Run outside the mod VM so binary screenshots never travel through Herdr's text command output.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const net = require("node:net");
const { spawn, execFileSync } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const { setTimeout: sleep } = require("node:timers/promises");

const ssh = ["-T", "-o", "BatchMode=yes", "-o", "ConnectTimeout=6", "-o", "StrictHostKeyChecking=yes"];
const opts = { windowsHide: true, timeout: 95000, maxBuffer: 20 * 1024 * 1024, stdio: "pipe" };

function sshTarget(host) {
  if (!/^(?:[a-z_][\w.-]*@)?[a-z0-9][\w.-]*$/i.test(host)) throw Error("Invalid SSH destination");
  return host;
}

function webURL(input) {
  const url = new URL(input);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) {
    throw Error("Enter an HTTP or HTTPS address without credentials.");
  }
  return url;
}

function loadConfig(configPath) {
  if (!fs.existsSync(configPath)) return { hosts: {}, androidAvd: "" };
  const raw = JSON.parse(fs.readFileSync(configPath, "utf8"));
  const hosts = raw.hosts && typeof raw.hosts === "object" ? raw.hosts : raw;
  const androidAvd = typeof raw.androidAvd === "string" ? raw.androidAvd.trim() : "";
  return { hosts, androidAvd };
}

function mobile(platform, host, start, androidAvd) {
  const avd = (process.env.SHEPHERD_ANDROID_AVD || androidAvd || "").replace(/[^A-Za-z0-9._-]/g, "");
  const ios = [
    'device=$(xcrun simctl list devices booted -j | python3 -c \'import json,sys;print(next((d["udid"] for k,v in json.load(sys.stdin)["devices"].items() if ".iOS-" in k for d in v),""))\')',
    start ? 'if test -z "$device"; then device=$(xcrun simctl list devices available -j | python3 -c \'import json,sys;print(next(d["udid"] for k,v in json.load(sys.stdin)["devices"].items() if ".iOS-" in k for d in v if d["name"].startswith("iPhone")))\'); xcrun simctl boot "$device"; fi' : "",
    'test -n "$device" || { echo "No running iPhone simulator. Choose Start." >&2; exit 1; }',
    start ? 'xcrun simctl bootstatus "$device" -b >/dev/null' : "",
    'dir=$(mktemp -d); trap \'rm -f "$dir/screen.png"; rmdir "$dir"\' EXIT',
    'xcrun simctl io "$device" screenshot --type=png "$dir/screen.png" >/dev/null',
    'cat "$dir/screen.png"',
  ];
  const android = [
    'sdk=/opt/homebrew/share/android-commandlinetools',
    'test -x "$sdk/emulator/emulator" || sdk="$HOME/Library/Android/sdk"',
    'test -x "$sdk/emulator/emulator" || sdk="${ANDROID_HOME:-$HOME/Android/Sdk}"',
    'export ANDROID_HOME="$sdk"',
    'adb="$sdk/platform-tools/adb"',
    `avd="${avd}"`,
    'if test -z "$avd" && test -x "$sdk/emulator/emulator"; then avd=$("$sdk/emulator/emulator" -list-avds | head -n 1); fi',
    'find_emu() { for id in $("$adb" devices | awk \'/^emulator-[0-9]+[[:space:]]+device/{print $1}\'); do if test -z "$avd" || "$adb" -s "$id" emu avd name | tr -d "\\r" | grep -qx "$avd"; then echo "$id"; break; fi; done; }',
    'device=$(find_emu)',
    start ? 'if test -z "$device" && test -n "$avd"; then nohup "$sdk/emulator/emulator" -avd "$avd" -no-window -no-audio -no-boot-anim </dev/null >/dev/null 2>&1 & fi' : "",
    start ? 'for i in $(seq 1 75); do device=$(find_emu); if test -n "$device" && test "$("$adb" -s "$device" shell getprop sys.boot_completed | tr -d "\\r")" = 1; then break; fi; sleep 1; done' : "",
    'test -n "$device" || { echo "No running Android emulator. Choose Start or configure androidAvd in preview-hosts.json." >&2; exit 1; }',
    '"$adb" -s "$device" exec-out screencap -p',
  ];
  const input = ["set -eu", "export LANG=C LC_ALL=C", ...(platform === "ios" ? ios : android), ""].join("\n");
  if (!host) return execFileSync("sh", ["-s"], { ...opts, input });
  return execFileSync("ssh", [...ssh, host, "sh -s"], { ...opts, input });
}

async function forward(host, remote) {
  const listener = net.createServer();
  const port = await new Promise((ok, fail) => listener.once("error", fail).listen(0, "127.0.0.1", () => ok(listener.address().port)));
  await new Promise(ok => listener.close(ok));
  const child = spawn("ssh", [...ssh, "-N", "-o", "ExitOnForwardFailure=yes", "-L", "127.0.0.1:" + port + ":127.0.0.1:" + remote, host],
    { stdio: "ignore", windowsHide: true });
  let error;
  child.on("error", e => { error = e; });
  for (let i = 0; i < 80 && child.exitCode === null && !error; i++) {
    await sleep(100);
    const ready = await new Promise(ok => {
      const socket = net.connect(port, "127.0.0.1");
      socket.on("connect", () => { socket.destroy(); ok(true); }).on("error", () => ok(false));
    });
    if (ready) return { port, child };
  }
  child.kill();
  throw Error("Cannot connect to " + host + " over SSH.");
}

async function web(input, host) {
  const url = webURL(input);
  const browser = [process.env.SHEPHERD_BROWSER, "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    "C:/Program Files/Google/Chrome/Application/chrome.exe", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/chromium", "/usr/bin/google-chrome"].find(f => f && fs.existsSync(f));
  if (!browser) throw Error("Install Chrome or Edge, or set SHEPHERD_BROWSER.");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "shepherd-web-"));
  let tunnel;
  try {
    if (host) {
      if (!["localhost", "127.0.0.1"].includes(url.hostname)) throw Error("Use localhost on a remote machine or select Local.");
      tunnel = await forward(host, url.port || (url.protocol === "https:" ? 443 : 80));
      url.hostname = "127.0.0.1";
      url.port = String(tunnel.port);
    }
    const output = path.join(dir, "page.png");
    execFileSync(browser, ["--headless", "--no-first-run", "--no-default-browser-check", "--disable-background-networking",
      "--user-data-dir=" + path.join(dir, "profile"), "--window-size=1280,900", "--virtual-time-budget=2500",
      "--screenshot=" + output, url.href], { ...opts, timeout: 35000 });
    return fs.readFileSync(output);
  } finally {
    tunnel?.child.kill();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 4 });
  }
}

async function main([platform, target, url, action]) {
  if (!["web", "ios", "android"].includes(platform)) throw Error("Unknown preview type.");
  const { hosts, androidAvd } = loadConfig(path.resolve(__dirname, "../../preview-hosts.json"));
  const host = target === "local" ? null : sshTarget(hosts[target] || target);
  const data = platform === "web" ? await web(url, host) : mobile(platform, host, action === "start", androidAvd);
  if (data.length < 32 || data.readUInt32BE(0) !== 0x89504e47) throw Error("No PNG received. Try refresh after startup.");
  const dir = path.join(__dirname, ".cache");
  fs.mkdirSync(dir, { recursive: true });
  const name = randomUUID() + ".png";
  fs.writeFileSync(path.join(dir, name), data);
  const frames = fs.readdirSync(dir).filter(f => /^[a-f0-9-]{36}\.png$/.test(f));
  for (const f of frames.sort((a, b) => fs.statSync(path.join(dir, b)).mtimeMs - fs.statSync(path.join(dir, a)).mtimeMs).slice(6)) {
    fs.rmSync(path.join(dir, f), { force: true });
  }
  console.log("mods/shepherd-live/.cache/" + name);
}

module.exports = { webURL, sshTarget, loadConfig };
if (require.main === module) main(process.argv.slice(2)).catch(e => {
  console.error(e.stderr?.toString().trim().slice(-280) || (e.cmd ? "Capture failed. Check the device or URL." : e.message));
  process.exitCode = 1;
});
