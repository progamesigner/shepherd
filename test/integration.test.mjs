import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { openScreen, screens } from "../shared/screens.js";
import { panelItems } from "../mods/shepherd-tabs/panels.js";

const root = resolve(import.meta.dirname, "..");
const read = path => readFileSync(path, "utf8");
const json = path => JSON.parse(read(path));
const target = () => mkdtempSync(join(tmpdir(), "Shepherd test "));
function install(home, ...args) {
  const env = { HOME: home, PATH: process.env.PATH, SHEPHERD_TARGET: home };
  execFileSync("sh", [join(root, "install.sh"), ...args], { env });
}

test("app install gives each mod local imports and leaves third-party mods alone", () => {
  const home = target(), app = join(home, ".config/herdr-app"), mods = join(app, "mods");
  mkdirSync(join(mods, "maestro"), { recursive: true });
  writeFileSync(join(mods, "maestro/mod.json"), "{}");
  writeFileSync(join(app, "keys.json"), '{"mine":{"x":"custom"}}');
  install(home, "--app-only");
  assert.ok(!existsSync(join(home, ".local/bin/shepherd")));
  assert.equal(json(join(app, "keys.json")).mine.x, "custom");
  assert.equal(read(join(mods, "maestro/mod.json")), "{}");
  for (const file of readdirSync(mods, { recursive: true })) {
    const path = join(mods, file);
    assert.ok(!lstatSync(path).isSymbolicLink(), file);
    if (!file.endsWith(".js")) continue;
    for (const [, spec] of read(path).matchAll(/from ["'](\.[^"']+)["']/g)) {
      const dep = resolve(dirname(path), spec);
      assert.ok(dep.startsWith(join(mods, file.split("/")[0]) + "/") && existsSync(dep), dep);
    }
  }
  const nodes = new Map();
  function visit(node) {
    nodes.set(node.id, node);
    if (node.content?.mod && node.id !== "maestro") assert.ok(existsSync(join(mods, node.content.mod, "main.js")), node.id);
    node.children?.forEach(visit);
  }
  visit(json(join(app, "layouts/Shepherd.json")));
  const work = nodes.get("work-body").children;
  assert.deepEqual(work.slice(-2).map(n => n.id), ["sheet-right-margin", "maestro"]);
  const maestro = nodes.get("maestro");
  assert.equal(maestro.type, "block");
  assert.equal(maestro.hidden, true);
  assert.equal(maestro.content.mod, "maestro");
  assert.equal(maestro.size.px, 420);
  assert.ok(maestro.min < 420 && maestro.max > 420);
  const body = nodes.get("panel-body"), panels = nodes.get("tabs").content.props.panels;
  body.children.unshift({ id: "extra" });
  panels.extra = { title: "Build logs" };
  assert.deepEqual(panelItems(body, panels).map(x => x.title), ["Build logs", "Project", "Preview"]);
});

test("installed screens open dialogs and never open Maestro", async () => {
  const calls = [];
  const host = { appHome: () => "/app", run: (...args) => calls.push(args), notify: msg => calls.push(msg.body),
    openOverlay: opts => calls.push(opts) };
  const { palette } = json(join(root, "mods/shepherd-tabs/mod.json"));
  for (const s of screens) {
    assert.ok(existsSync(join(root, s.icon)), s.icon);
    assert.ok(palette.some(p => p.command === "shepherd-tabs." + s.id));
    await openScreen(s.id, host, path => path.startsWith("/app/mods/" + s.mod + "/"));
    assert.deepEqual(calls.pop(), { mod: s.mod, kind: "dialog", width: 1, height: 1 });
  }
  await openScreen("overview", host, path => path.endsWith("mod.json"));
  await openScreen("overview", host, () => false);
  assert.deepEqual(calls, []);
  await openScreen("swarm", host, () => true);
  assert.deepEqual(calls, []);
});

test("CLI-only install routes hooks, aliases, arguments and screen commands", () => {
  const home = target(), bin = join(home, ".local/bin");
  mkdirSync(join(home, ".copilot"));
  mkdirSync(join(home, ".config/opencode"), { recursive: true });
  install(home, "--cli-only");
  assert.ok(!existsSync(join(home, ".config/herdr-app")));
  assert.match(read(join(home, ".copilot/hooks/shepherd-status.json")), /shepherd hook copilot/);
  assert.match(read(join(home, ".config/opencode/plugins/shepherd-session/tui.js")), /"shepherd", \["report"\]/);
  const env = { HOME: home, PATH: bin + ":" + process.env.PATH };
  for (const file of ["herdr-app", "hc"])
    writeFileSync(join(bin, file), '#!/bin/sh\nprintf "%s\\n" "$@" > "$HOME/calls"\n', { mode: 0o755 });
  const run = (name, args, input = "") => execFileSync(join(bin, name), args, { input, env, encoding: "utf8" });
  for (const id of ["overview", "swarm"]) {
    run("shepherd", ["open", id]);
    assert.equal(read(join(home, "calls")), "do\nshepherd-tabs." + id + "\n");
  }
  assert.equal(spawnSync(join(bin, "shepherd"), ["open", "../bad"], { env }).status, 2);
  const request = '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}\n';
  assert.equal(run("shepherd-codex-statusline", [], request), run("shepherd", ["statusline", "codex"], request));
  assert.equal(run("shepherd-copilot-status", ["Stop"]), "");
  assert.equal(run("shepherd-report", [], "{}"), "");
  env.HC_TERMINAL_ID = "t1";
  for (const [name, args] of [["shepherd", ["handoff"]], ["shepherd-handoff", []]]) {
    run(name, [...args, "t2", "a title with spaces"]);
    const [verb, id, label] = read(join(home, "calls")).split("\n");
    assert.deepEqual([verb, id], ["label", "t2"]);
    assert.equal(JSON.parse(label.split("=")[1]).title, "a title with spaces");
  }
});
