#!/usr/bin/env node
// Installs Shepherd layout, self-contained mods, unified CLI, and drop-in integrations.
// Usage: node scripts/install.mjs [--app-only | --cli-only]

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TARGET = process.env.SHEPHERD_TARGET || process.env.HOME || os.homedir();

const info = msg => process.stdout.write(` [INFO] ➜ ${msg}\n`);
const fail = msg => { process.stderr.write(` [FAIL] ✖ ${msg}\n`); process.exit(1); };

function backupAndEnsure(dest) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  if (fs.existsSync(dest) && fs.statSync(dest).isFile()) {
    fs.copyFileSync(dest, `${dest}.bak`);
    info(`Backed up "${dest}" because file already existed`);
  }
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
    backupAndEnsure(dst);
    if (/\.(?:js|mjs)$/.test(src)) {
      const text = fs.readFileSync(src, "utf8");
      fs.writeFileSync(dst, rewriteCoreImports(text, src));
    } else {
      fs.copyFileSync(src, dst);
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
    backupAndEnsure(dst);
    fs.writeFileSync(dst, text);
  }
}

function installApp() {
  const appDir = path.join(TARGET, ".config", "herdr-app");

  for (const src of walkFiles(path.join(ROOT, "layouts"))) {
    const rel = path.relative(ROOT, src);
    const dst = path.join(appDir, rel);
    backupAndEnsure(dst);
    fs.copyFileSync(src, dst);
  }

  const modsDir = path.join(ROOT, "mods");
  for (const entry of fs.readdirSync(modsDir, { withFileTypes: true })) {
    if (entry.isDirectory()) installMod(entry.name, appDir);
  }

  const keysSrc = path.join(ROOT, "keys.json");
  const keysDst = path.join(appDir, "keys.json");
  backupAndEnsure(keysDst);
  let existing = {};
  if (fs.existsSync(keysDst)) {
    try { existing = JSON.parse(fs.readFileSync(keysDst, "utf8") || "{}"); } catch { existing = {}; }
  }
  const incoming = JSON.parse(fs.readFileSync(keysSrc, "utf8"));
  fs.writeFileSync(keysDst, JSON.stringify(deepMerge(existing, incoming), null, 2) + "\n");
}

function installCli() {
  const binDir = path.join(TARGET, ".local", "bin");
  const libDir = path.join(binDir, ".shepherd");

  for (const sub of ["cli", "core"]) {
    const srcDir = path.join(ROOT, sub);
    for (const src of walkFiles(srcDir)) {
      const rel = path.relative(srcDir, src);
      const dst = path.join(libDir, sub, rel);
      backupAndEnsure(dst);
      fs.copyFileSync(src, dst);
    }
  }

  const cliPath = path.join(binDir, "shepherd");
  backupAndEnsure(cliPath);
  fs.writeFileSync(cliPath, '#!/bin/sh\nexec node "${0%/*}/.shepherd/cli/shepherd.mjs" "$@"\n', { mode: 0o755 });
  fs.chmodSync(cliPath, 0o755);

  const copilotDir = process.env.COPILOT_HOME || path.join(TARGET, ".copilot");
  if (fs.existsSync(copilotDir) && fs.statSync(copilotDir).isDirectory()) {
    const src = path.join(ROOT, "integrations", "copilot", "hooks", "shepherd-status.json");
    const dst = path.join(copilotDir, "hooks", "shepherd-status.json");
    backupAndEnsure(dst);
    fs.copyFileSync(src, dst);
  }

  const opencodeDir = path.join(TARGET, ".config", "opencode");
  if (fs.existsSync(opencodeDir) && fs.statSync(opencodeDir).isDirectory()) {
    const srcRoot = path.join(ROOT, "integrations", "opencode");
    for (const src of walkFiles(srcRoot)) {
      const rel = path.relative(srcRoot, src);
      const dst = path.join(opencodeDir, rel);
      backupAndEnsure(dst);
      fs.copyFileSync(src, dst);
    }
  }
}

if (!fs.existsSync(TARGET) || !fs.statSync(TARGET).isDirectory()) {
  fail(`The target directory "${TARGET}" does not exist.`);
}

const args = process.argv.slice(2);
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
info("Installed Shepherd");
