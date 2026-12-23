#!/usr/bin/env node
// Installs Shepherd layout, self-contained mods, unified CLI, and drop-in integrations.
// Usage: node scripts/install.mjs [--app-only | --cli-only]

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TARGET = process.env.SHEPHERD_TARGET || process.env.HOME || os.homedir();
// Maps each installed path to the hash of what Shepherd last wrote there.
const RECORD = path.join(TARGET, ".local", "state", "shepherd", "installed.json");

const info = msg => process.stdout.write(` [INFO] ➜ ${msg}\n`);
const fail = msg => { process.stderr.write(` [FAIL] ✖ ${msg}\n`); process.exit(1); };

const sha256 = data => crypto.createHash("sha256").update(data).digest("hex");

function readRecord() {
  try { return JSON.parse(fs.readFileSync(RECORD, "utf8")) || {}; } catch { return {}; }
}

function writeRecord() {
  fs.mkdirSync(path.dirname(RECORD), { recursive: true });
  fs.writeFileSync(RECORD, JSON.stringify(written, null, 2) + "\n");
}

// Copies a file to the first free backup name, unless a backup already holds the same content.
function backup(dest, current) {
  let bak = `${dest}.bak`;
  for (let n = 1; fs.existsSync(bak); n++) {
    if (fs.statSync(bak).isFile() && fs.readFileSync(bak).equals(current)) return;
    bak = `${dest}.bak.${n}`;
  }
  fs.copyFileSync(dest, bak, fs.constants.COPYFILE_EXCL);
  info(`Backed up "${dest}" to "${bak}" because Shepherd has no record of writing that content`);
}

function replaceFile(dest, content, options) {
  const next = Buffer.from(content);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const current = fs.existsSync(dest) ? fs.readFileSync(dest) : null;
  if (!current?.equals(next)) {
    if (current && written[dest] !== sha256(current)) backup(dest, current);
    fs.writeFileSync(dest, next, options);
  }
  written[dest] = sha256(next);
}

function deepMerge(base, patch) {
  if (!base || typeof base !== "object" || Array.isArray(base)) return patch;
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) return patch;
  const out = { ...base };
  for (const [k, v] of Object.entries(patch)) {
    out[k] = k in out ? deepMerge(out[k], v) : v;
  }
  return out;
}

function walkFiles(dir, skipNames = new Set(["test", "tests", ".cache"])) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (skipNames.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(full, skipNames));
    else if (entry.isFile() || entry.isSymbolicLink()) out.push(full);
  }
  return out;
}

// Rewrites relative imports targeting repo `core/` into `./core/...` inside each installed mod,
// and collects transitive core files so every installed mod is completely self-contained.
function installMod(modName, appDir) {
  const srcRoot = path.join(ROOT, "mods", modName);
  const dstRoot = path.join(appDir, "mods", modName);
  const coreRoot = path.join(ROOT, "core");
  const neededCore = new Set();

  const rewriteCoreImports = (source, filePath) => {
    const fileDir = path.dirname(filePath);
    const relFromMod = path.relative(srcRoot, fileDir);
    const depth = relFromMod ? relFromMod.split(path.sep).length : 0;
    const toModCore = depth === 0 ? "./core/" : `${"../".repeat(depth)}core/`;
    return source.replace(/(from\s+["'])(\.\.(?:\/\.\.)*\/core\/)([^"']+)(["'])/g, (full, pre, _rel, target, post) => {
      const resolved = path.resolve(fileDir, _rel + target);
      if (resolved.startsWith(coreRoot + path.sep)) {
        const coreRel = path.relative(coreRoot, resolved).replaceAll(path.sep, "/");
        neededCore.add(coreRel);
        return `${pre}${toModCore}${coreRel}${post}`;
      }
      return full;
    });
  };

  for (const src of walkFiles(srcRoot)) {
    const rel = path.relative(srcRoot, src);
    const dst = path.join(dstRoot, rel);
    if (/\.(?:js|mjs)$/.test(src)) {
      const text = fs.readFileSync(src, "utf8");
      replaceFile(dst, rewriteCoreImports(text, src));
    } else {
      replaceFile(dst, fs.readFileSync(src));
    }
  }

  // Copy all transitively referenced core/ modules into this mod's local core/ directory.
  const queue = [...neededCore];
  const copied = new Set();
  while (queue.length) {
    const rel = queue.shift();
    if (copied.has(rel)) continue;
    copied.add(rel);
    const src = path.join(coreRoot, rel);
    if (!fs.existsSync(src)) continue;
    const text = fs.readFileSync(src, "utf8");
    for (const m of text.matchAll(/from\s+["'](\.\/[^"']+)["']/g)) {
      const dep = path.relative(coreRoot, path.resolve(path.dirname(src), m[1])).replaceAll(path.sep, "/");
      if (!dep.startsWith("..") && !copied.has(dep)) queue.push(dep);
    }
    const dst = path.join(dstRoot, "core", rel);
    replaceFile(dst, text);
  }
}

function installApp() {
  const appDir = path.join(TARGET, ".config", "herdr-app");

  for (const src of walkFiles(path.join(ROOT, "layouts"))) {
    const rel = path.relative(ROOT, src);
    const dst = path.join(appDir, rel);
    replaceFile(dst, fs.readFileSync(src));
  }

  const modsDir = path.join(ROOT, "mods");
  for (const entry of fs.readdirSync(modsDir, { withFileTypes: true })) {
    if (entry.isDirectory()) installMod(entry.name, appDir);
  }

  const keysSrc = path.join(ROOT, "keys.json");
  const keysDst = path.join(appDir, "keys.json");
  let existing = {};
  if (fs.existsSync(keysDst)) {
    try { existing = JSON.parse(fs.readFileSync(keysDst, "utf8") || "{}"); } catch { existing = {}; }
  }
  const incoming = JSON.parse(fs.readFileSync(keysSrc, "utf8"));
  const merged = deepMerge(existing, incoming);
  // Skipping also keeps the file out of the record, so it still counts as the user's.
  if (JSON.stringify(merged) === JSON.stringify(existing)) return;
  replaceFile(keysDst, JSON.stringify(merged, null, 2) + "\n");
}

function installCli() {
  const binDir = path.join(TARGET, ".local", "bin");
  const libDir = path.join(binDir, ".shepherd");

  for (const sub of ["cli", "core"]) {
    const srcDir = path.join(ROOT, sub);
    for (const src of walkFiles(srcDir)) {
      const rel = path.relative(srcDir, src);
      const dst = path.join(libDir, sub, rel);
      replaceFile(dst, fs.readFileSync(src));
    }
  }

  const cliPath = path.join(binDir, "shepherd");
  replaceFile(cliPath, '#!/bin/sh\nexec node "${0%/*}/.shepherd/cli/shepherd.mjs" "$@"\n', { mode: 0o755 });
  fs.chmodSync(cliPath, 0o755);

  const copilotDir = process.env.COPILOT_HOME || path.join(TARGET, ".copilot");
  if (fs.existsSync(copilotDir) && fs.statSync(copilotDir).isDirectory()) {
    const src = path.join(ROOT, "integrations", "copilot", "hooks", "shepherd-status.json");
    const dst = path.join(copilotDir, "hooks", "shepherd-status.json");
    replaceFile(dst, fs.readFileSync(src));
  }

  const opencodeDir = path.join(TARGET, ".config", "opencode");
  if (fs.existsSync(opencodeDir) && fs.statSync(opencodeDir).isDirectory()) {
    const srcRoot = path.join(ROOT, "integrations", "opencode");
    for (const src of walkFiles(srcRoot)) {
      const rel = path.relative(srcRoot, src);
      const dst = path.join(opencodeDir, rel);
      replaceFile(dst, fs.readFileSync(src));
    }
  }
}

if (!fs.existsSync(TARGET) || !fs.statSync(TARGET).isDirectory()) {
  fail(`The target directory "${TARGET}" does not exist.`);
}

const args = process.argv.slice(2);
const written = readRecord();
info(`Installing Shepherd into ${TARGET}`);
if (args.length === 0) {
  installApp();
  installCli();
} else if (args.length === 1 && args[0] === "--app-only") {
  installApp();
} else if (args.length === 1 && args[0] === "--cli-only") {
  installCli();
} else {
  fail("Usage: sh install.sh [--cli-only | --app-only]");
}
writeRecord();
info("Installed Shepherd");
