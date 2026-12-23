import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

const ROOT = path.resolve(".");
const LAYOUT = "layouts/Shepherd.json";
const MOD = "mods/shepherd-chat/main.js";
const USER_LAYOUT = '{"mine": true}\n';
const USER_KEYS = '{"global":{"ctrl-k":"app.palette"},"layout:Shepherd":{"ctrl-`":"my.own"}}';

// A home directory and a private copy of the release, so a test can publish a newer version.
function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "shepherd-backup-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const home = path.join(dir, "home");
  const release = path.join(dir, "release");
  const app = path.join(home, ".config", "herdr-app");
  fs.mkdirSync(path.join(app, "layouts"), { recursive: true });
  for (const name of ["cli", "core", "integrations", "keys.json", "layouts", "mods", "scripts", "install.sh"]) {
    fs.cpSync(path.join(ROOT, name), path.join(release, name), { recursive: true });
  }
  const env = { ...process.env, HOME: home, SHEPHERD_TARGET: home };
  delete env.COPILOT_HOME;
  return {
    home,
    install: () => execFileSync("sh", [path.join(release, "install.sh")], { env, encoding: "utf8" }),
    publish: version => {
      fs.appendFileSync(path.join(release, LAYOUT), `\n${" ".repeat(version)}`);
      fs.appendFileSync(path.join(release, MOD), `\n// version ${version}\n`);
      fs.writeFileSync(path.join(release, "keys.json"), JSON.stringify({ "layout:Shepherd": { "ctrl-`": `v${version}` } }));
    },
    read: file => fs.readFileSync(path.join(app, file), "utf8"),
    write: (file, text) => fs.writeFileSync(path.join(app, file), text),
    backups: () => fs.readdirSync(home, { recursive: true })
      .filter(file => /\.bak(\.\d+)?$/.test(file))
      .map(file => path.relative(app, path.join(home, file)).replaceAll(path.sep, "/")).sort(),
  };
}

test("the user's own files stay in .bak through repeated installs and updates", t => {
  const { install, publish, read, write, backups } = setup(t);
  write(LAYOUT, USER_LAYOUT);
  write("keys.json", USER_KEYS);
  install();
  install();
  for (const version of [2, 3]) {
    publish(version);
    install();
  }
  assert.equal(read(`${LAYOUT}.bak`), USER_LAYOUT);
  assert.equal(read("keys.json.bak"), USER_KEYS);
  assert.deepEqual(backups(), ["keys.json.bak", `${LAYOUT}.bak`]);
  assert.match(read(MOD), /version 3/);
  assert.deepEqual(JSON.parse(read("keys.json")), { global: { "ctrl-k": "app.palette" }, "layout:Shepherd": { "ctrl-`": "v3" } });
});

test("every edit made after an install gets its own backup", t => {
  const { install, publish, read, write } = setup(t);
  write(LAYOUT, USER_LAYOUT);
  install();
  for (const version of [2, 3]) {
    write(LAYOUT, `edit ${version}`);
    write(MOD, `// edit ${version}`);
    write("keys.json", `{"edit":${version}}`);
    publish(version);
    install();
  }
  assert.deepEqual(["", ".1", ".2"].map(n => read(`${LAYOUT}.bak${n}`)), [USER_LAYOUT, "edit 2", "edit 3"]);
  assert.deepEqual(["", ".1"].map(n => read(`${MOD}.bak${n}`)), ["// edit 2", "// edit 3"]);
  assert.deepEqual(["", ".1"].map(n => read(`keys.json.bak${n}`)), ['{"edit":2}', '{"edit":3}']);
});

test("a keys.json that does not parse is kept before it is replaced", t => {
  const { install, read, write } = setup(t);
  write("keys.json", USER_KEYS);
  install();
  write("keys.json", '{"global": {');
  const output = install();
  assert.equal(read("keys.json.bak"), USER_KEYS);
  assert.equal(read("keys.json.bak.1"), '{"global": {');
  assert.match(output, /keys\.json\.bak\.1/);
  assert.equal(JSON.parse(read("keys.json"))["layout:Shepherd"]["ctrl-`"], "shepherd-workspace.chat");
});

test("an unchanged file is neither backed up nor rewritten", t => {
  const { install, publish, read, write, backups } = setup(t);
  const complete = '{"layout:Shepherd":{"ctrl-`":"shepherd-workspace.chat"},"global":{}}';
  write("keys.json", complete);
  install();
  install();
  assert.equal(read("keys.json"), complete);
  assert.deepEqual(backups(), []);
  publish(2);
  install();
  assert.equal(read("keys.json.bak"), complete, "a keys.json the installer left alone is still the user's");
});

test("backups from an installer that kept no record are left alone", t => {
  const { install, publish, read, write } = setup(t);
  write(`${LAYOUT}.bak`, USER_LAYOUT);
  write(LAYOUT, "unknown origin");
  install();
  publish(2);
  install();
  assert.equal(read(`${LAYOUT}.bak`), USER_LAYOUT);
  assert.equal(read(`${LAYOUT}.bak.1`), "unknown origin");
  assert.throws(() => read(`${LAYOUT}.bak.2`), { code: "ENOENT" });
});
