import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

const ROOT = path.resolve(".");

function walk(dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p));
    else out.push(p);
  }
  return out;
}

test("repository contains zero symlinks", () => {
  const symlinks = [];
  for (const dir of ["core", "cli", "mods", "layouts", "integrations", "examples", "scripts", "tests", "perf"]) {
    const base = path.join(ROOT, dir);
    if (!fs.existsSync(base)) continue;
    const scan = d => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name);
        if (e.isSymbolicLink()) symlinks.push(p);
        else if (e.isDirectory()) scan(p);
      }
    };
    scan(base);
  }
  assert.deepEqual(symlinks, []);
});

test("app-only install produces self-contained mods, merges keys.json, and preserves third-party mods", () => {
  const target = fs.mkdtempSync(path.join(os.tmpdir(), "shepherd-app-install-"));
  try {
    const appDir = path.join(target, ".config", "herdr-app");
    fs.mkdirSync(path.join(appDir, "mods", "custom-mod"), { recursive: true });
    fs.writeFileSync(path.join(appDir, "mods", "custom-mod", "main.js"), "// keep me\n");
    fs.writeFileSync(path.join(appDir, "keys.json"), JSON.stringify({ global: { "ctrl-k": "app.palette" } }));

    execFileSync("sh", [path.join(ROOT, "install.sh"), "--app-only"], {
      env: { ...process.env, HOME: target, SHEPHERD_TARGET: target },
    });

    assert.ok(fs.existsSync(path.join(appDir, "layouts", "Shepherd.json")));
    assert.ok(fs.existsSync(path.join(appDir, "mods", "custom-mod", "main.js")));

    // All 5 shepherd-* mods are installed and every relative import resolves inside its own mod directory.
    for (const mod of ["shepherd-workspace", "shepherd-chat", "shepherd-project", "shepherd-preview", "shepherd-live"]) {
      const modDir = path.join(appDir, "mods", mod);
      assert.ok(fs.existsSync(path.join(modDir, "mod.json")), `${mod} mod.json missing`);
      assert.ok(fs.existsSync(path.join(modDir, "main.js")), `${mod} main.js missing`);
      for (const file of walk(modDir)) {
        if (!file.endsWith(".js")) continue;
        const src = fs.readFileSync(file, "utf8");
        for (const m of src.matchAll(/from\s+["'](\.[^"']+)["']/g)) {
          const resolved = path.resolve(path.dirname(file), m[1]);
          assert.ok(resolved.startsWith(modDir + path.sep), `${file} imports outside mod: ${m[1]}`);
          assert.ok(fs.existsSync(resolved), `${file} missing local import: ${m[1]}`);
        }
      }
    }

    // Core modules were copied locally into shepherd-workspace/core/.
    assert.ok(fs.existsSync(path.join(appDir, "mods", "shepherd-workspace", "core", "protocol.js")));
    assert.ok(fs.existsSync(path.join(appDir, "mods", "shepherd-workspace", "core", "providers.js")));

    // keys.json merged without jq.
    const keys = JSON.parse(fs.readFileSync(path.join(appDir, "keys.json"), "utf8"));
    assert.equal(keys.global["ctrl-k"], "app.palette");
    assert.equal(keys["layout:Shepherd"]["ctrl-`"], "shepherd-workspace.chat");
  } finally {
    fs.rmSync(target, { recursive: true, force: true });
  }
});

test("cli-only install deploys unified shepherd CLI without legacy aliases and installs drop-in integrations", () => {
  const target = fs.mkdtempSync(path.join(os.tmpdir(), "shepherd-cli-install-"));
  try {
    fs.mkdirSync(path.join(target, ".copilot"), { recursive: true });
    fs.mkdirSync(path.join(target, ".config", "opencode"), { recursive: true });

    execFileSync("sh", [path.join(ROOT, "install.sh"), "--cli-only"], {
      env: { ...process.env, HOME: target, SHEPHERD_TARGET: target, COPILOT_HOME: path.join(target, ".copilot") },
    });

    const binDir = path.join(target, ".local", "bin");
    const cli = path.join(binDir, "shepherd");
    assert.ok(fs.existsSync(cli));
    for (const legacy of ["shepherd-report", "shepherd-handoff", "shepherd-codex-statusline", "shepherd-copilot-status"]) {
      assert.equal(fs.existsSync(path.join(binDir, legacy)), false, `legacy alias ${legacy} should not be installed`);
    }

    const help = execFileSync(cli, ["--help"], { encoding: "utf8" });
    assert.doesNotMatch(help, /shepherd report/);
    assert.ok(!fs.existsSync(path.join(binDir, ".shepherd", "cli", "report.mjs")));
    assert.match(help, /shepherd usage/);
    assert.match(help, /shepherd statusline codex/);

    const log = path.join(target, "labels");
    fs.writeFileSync(path.join(binDir, "hc"), '#!/bin/sh\nprintf "%s\\n" "$@" >> "$HOME/labels"\n', { mode: 0o755 });
    const env = { ...process.env, PATH: binDir + ":" + process.env.PATH, HOME: target,
      XDG_CACHE_HOME: target, HC_TERMINAL_ID: "t1", COPILOT_HOME: path.join(target, ".copilot") };
    const file = path.join(target, "turn.jsonl");
    fs.writeFileSync(file, '{"type":"turn_context","payload":{"model":"demo","effort":"high"}}\n');
    const sessions = path.join(env.COPILOT_HOME, "session-state", "test");
    fs.mkdirSync(sessions, { recursive: true });
    fs.writeFileSync(path.join(sessions, "events.jsonl"), '{"type":"session.model_change","data":{"newModel":"demo"}}\n');
    for (const [agent, event, payload] of [
      ["claude", "Stop", { model: "demo" }],
      ["codex", "Stop", { transcript_path: file }],
      ["antigravity", "Stop", { modelName: "demo" }],
      ["opencode", "session.updated", { session: { model_id: "demo" }, events: [{ type: "session.started" }] }],
      ["copilot", "sessionStart", { sessionId: "test" }],
    ]) {
      execFileSync(cli, ["hook", agent, event], { env, input: JSON.stringify(payload) });
    }
    const labels = fs.readFileSync(log, "utf8");
    assert.equal(labels.match(/^shepherd.session=.*"model":"demo"/gm)?.length, 5);
    assert.equal(labels.match(/^shepherd.activity=/gm)?.length, 5);
    assert.doesNotMatch(labels, /shepherd\.quota=/);

    assert.ok(fs.existsSync(path.join(target, ".copilot", "hooks", "shepherd-status.json")));
    assert.ok(fs.existsSync(path.join(target, ".config", "opencode", "plugins", "shepherd-session", "tui.js")));
  } finally {
    fs.rmSync(target, { recursive: true, force: true });
  }
});
