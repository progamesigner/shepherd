// Count handwritten source lines/bytes and measure a fresh isolated installation.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

const root = path.resolve(process.argv[2] ?? ".");
const totals = { Runtime: [0, 0], Tests: [0, 0], "Perf and examples": [0, 0], "Third-party": [0, 0] };
const tracked = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: root }).toString("utf8");

for (const name of new Set(tracked.split("\0").filter(Boolean))) {
  const full = path.join(root, name);
  let st;
  try { st = fs.lstatSync(full); } catch { continue; }
  if (st.isSymbolicLink() || !st.isFile()) continue;
  if (!/\.(?:js|cjs|mjs|sh)$/.test(name)) continue;
  const parts = name.split("/");
  let group = "Runtime";
  if (name.startsWith("mods/shepherd-project/changes/") || name.startsWith("mods/shepherd-project/history/")) group = "Third-party";
  else if (parts[0] === "tests") group = "Tests";
  else if (parts[0] === "perf" || parts[0] === "examples") group = "Perf and examples";
  const data = fs.readFileSync(full);
  const lines = data.toString("utf8").split("\n").length;
  totals[group][0] += lines;
  totals[group][1] += data.length;
}

const hw = [0, 0];
for (const [k, v] of Object.entries(totals)) {
  if (k !== "Third-party") { hw[0] += v[0]; hw[1] += v[1]; }
  console.log(k, v[0], "lines", v[1], "bytes");
}
console.log("Handwritten", hw[0], "lines", hw[1], "bytes");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "shepherd-perf-size-"));
try {
  execFileSync("sh", [path.join(root, "install.sh")], { env: { ...process.env, HOME: tmp, SHEPHERD_TARGET: tmp }, stdio: "ignore" });
  const sumBytes = dir => fs.readdirSync(dir, { withFileTypes: true })
    .reduce((acc, e) => acc + (e.isDirectory() ? sumBytes(path.join(dir, e.name)) : fs.statSync(path.join(dir, e.name)).size), 0);
  console.log("Installed bytes", sumBytes(tmp));
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
