import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { webURL, sshTarget, loadConfig } = require("../../mods/shepherd-live/capture.cjs");

test("shepherd-live validates URLs, SSH hosts, and preview-hosts.json config", () => {
  assert.equal(webURL("http://localhost:3000").hostname, "localhost");
  assert.throws(() => webURL("file:///etc/passwd"));
  assert.throws(() => webURL("https://user:pass@example.com"));
  assert.equal(sshTarget("dev@mac-mini.local"), "dev@mac-mini.local");
  assert.throws(() => sshTarget("bad host; rm -rf /"));

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "shepherd-live-test-"));
  try {
    const cfg = path.join(tmp, "preview-hosts.json");
    fs.writeFileSync(cfg, JSON.stringify({ hosts: { sim: "dev@mac" }, simulators: ["sim"], androidAvd: "Pixel_9" }));
    assert.deepEqual(loadConfig(cfg), { hosts: { sim: "dev@mac" }, androidAvd: "Pixel_9" });
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
