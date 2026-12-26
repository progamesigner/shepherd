import { spawn, execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import { createConnection, createServer } from "node:net";
import { homedir } from "node:os";
import { createInterface } from "node:readline";
import { LABELS } from "../core/protocol.js";
import { PROVIDERS } from "../core/providers.js";
import { CodexChat } from "./chat-codex.mjs";
import { AcpChat } from "./chat-acp.mjs";

const servers = {
  codex: [CodexChat, "codex", "app-server", "--listen", "stdio://"],
  opencode: [AcpChat, "opencode", "acp"],
  copilot: [AcpChat, "copilot", "--acp"],
  antigravity: [AcpChat, "agy", "acp"],
};

const dir = `${homedir()}/.local/state/shepherd/chat`;
const socket = id => `${dir}/${id}.sock`;
const encode = value => JSON.stringify(value) + "\n";

// A short-lived client runs on the terminal machine for each Herdr exec.
export async function client(terminal, id, request) {
  if (!/^[a-f0-9]{16}$/.test(id)) return 2;
  const conn = createConnection(socket(id));
  conn.setTimeout(10000, () => conn.destroy(Error("Chat timed out")));
  conn.on("error", () => { console.error("Chat disconnected. Check the terminal."); process.exitCode = 1; });
  conn.on("connect", () => conn.write(encode({ terminal, request })));
  conn.pipe(process.stdout);
}

export async function serve(provider, args) {
  if (provider === "agy") provider = "antigravity";
  const custom = provider === "acp" && args[0] === "--" && args[1];
  const spec = custom ? [AcpChat, ...args.slice(1)] : !args.length && Object.hasOwn(servers, provider) && servers[provider];
  if (!spec) { console.error("Unknown chat server. See shepherd --help."); return 2; }
  const [Adapter, program, ...flags] = spec;
  const name = custom ? program.split("/").pop() : PROVIDERS[provider].name;
  const terminal = process.env.HC_TERMINAL_ID;
  if (!terminal) { console.error("Start this command inside a Herdr terminal."); return 1; }
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const id = randomBytes(8).toString("hex");
  const label = value => execFileSync("hc", ["label", terminal, LABELS.chatServer + "=" + value], { stdio: "ignore", timeout: 3000 });
  const child = spawn(program, flags, { stdio: ["pipe", "pipe", "inherit"] });
  const status = state => {
    const app = state === "clear" ? "" : `:app=${provider}`;
    process.stdout.write(`\x1b]7501;state=${state}${app}\x1b\\`);
  };
  const chat = new Adapter(msg => child.stdin.write(encode(msg)), status, name);
  const server = createServer(conn => {
    conn.on("error", () => {});
    conn.setTimeout(15000, () => conn.destroy());
    createInterface({ input: conn }).once("line", async line => {
      try {
        const packet = JSON.parse(line);
        if (packet.terminal !== terminal) throw Error("Terminal changed");
        const result = await chat.action(JSON.parse(packet.request));
        conn.end(encode({ ok: true, ...result }));
      } catch (error) { conn.end(encode({ error: error.message })); }
    });
  });
  let published = false, closed = false;
  const close = error => {
    if (closed) return;
    closed = true;
    for (const call of chat.calls.values()) call.reject(Error(name + " disconnected"));
    chat.calls.clear();
    if (error) { console.error(error.message); process.exitCode = 1; }
    server.close();
    child.kill();
    if (published) {
      published = false;
      try { label(""); } catch {}
    }
    if (chat.state) status("clear");
  };
  for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) process.once(sig, () => close());
  child.once("error", close);
  child.stdin.on("error", close);
  child.once("exit", code => close(code ? Error(name + " exited with code " + code) : null));
  server.once("error", close);
  createInterface({ input: child.stdout }).on("line", line => {
    try { chat.receive(JSON.parse(line)); } catch (error) { close(error); }
  });
  try {
    console.log(`Starting ${name} · ${chat.agent.protocol}…`);
    await chat.start();
    if (closed) return;
    server.listen(socket(id), () => {
      try {
        published = true;
        label(id);
        console.log("Open Chat with Ctrl + `. Press Ctrl+C here to end this session.");
      } catch (error) { close(error); }
    });
  } catch (error) { close(error); }
}
