# Agent setup and CLI

[Home](../README.md) · [Install](install.md) · [Data reference](data.md)

Install the CLI on every machine that runs coding agents. The [install guide](install.md) says what this writes and how to update or remove it.

```sh
sh install.sh --cli-only
```

Verify inside a `herdr-core` terminal:

```sh
command -v shepherd hc node
shepherd --help
test -n "$HC_TERMINAL_ID" && echo "Inside herdr-core"
```

## Harness setup

| Harness | Auto-installed by `install.sh --cli-only` | Manual configuration |
| --- | --- | --- |
| **Claude Code** | `~/.local/bin/shepherd` | Set status line command to `shepherd statusline claude --mode auto` |
| **Antigravity CLI** | `~/.local/bin/shepherd` | Set status line command to `shepherd statusline antigravity --mode auto` |
| **Copilot CLI** | `~/.local/bin/shepherd` + `~/.copilot/hooks/shepherd-status.json` (when `~/.copilot` or `$COPILOT_HOME` exists) | Set status line command to `shepherd statusline copilot --mode auto` |
| **Codex** | `~/.local/bin/shepherd` | Add `[mcp_servers.shepherd-statusline]` in `~/.codex/config.toml` |
| **OpenCode** | `~/.local/bin/shepherd` + `~/.config/opencode/plugins/shepherd-session/tui.js` (when `~/.config/opencode` exists) | Restart OpenCode TUI |

### Claude Code, Antigravity, and Copilot CLI

`shepherd statusline <agent> --mode auto` reads status line JSON from stdin and forwards it asynchronously to `shepherd report` when running inside `herdr-core`.

- Inside `herdr-core`: `auto` draws prompt cache status for Claude (`cache` mode) and stays silent for Antigravity and Copilot.
- Outside `herdr-core`: `auto` selects `compact` (`project · branch | model | ctx N%`).
- Explicit modes: `silent`, `compact`, `full` (adds effort and cost), and `cache` (Claude only, skips Git).

If you prefer keeping your own custom status line script, pipe its JSON to `shepherd report` in the background:

```sh
command -v shepherd >/dev/null && { printf '%s' "$input" | shepherd report >/dev/null 2>&1 & }
```

### Chat servers

Install the updated Shepherd CLI on the Mac or Linux agent machine and the updated mod on the viewing computer. Sign in with the agent's regular CLI first. [Start a server session](workspace.md#start-a-server-session) inside a Herdr terminal. Chat does not require hooks or a status line.

Shepherd launches `codex app-server --listen stdio://`, `opencode acp`, `copilot --acp` or `agy acp`. Check the installed CLI's help if the command is unavailable. Codex supports command approvals in Chat. File edit approvals, network permissions and interactive questions return an unsupported request error.

For another [ACP v1](https://agentclientprotocol.com/protocol/v1/initialization) agent, run `shepherd chat acp -- PROGRAM [ARGS...]`. For example, `shepherd chat acp -- opencode acp` launches OpenCode. Shepherd starts the program directly in the current folder. It must speak newline-delimited JSON-RPC over stdio. Chat does not provide client-side file or terminal operations. If an agent only offers persistent permissions, Chat cancels that request.

### Codex

For the Codex terminal status line, merge the following into `~/.codex/config.toml` (runs natively on Node.js, no Python required):

```toml
[features]
tui_extensions_statusline = true

[tui]
status_line_provider = { server = "shepherd-statusline", tool = "statusline" }

[mcp_servers.shepherd-statusline]
command = "shepherd"
args = ["statusline", "codex"]
env_vars = ["HC_TERMINAL_ID", "HC_SCOPE", "HC_TERMINAL_SOCKET", "XDG_CACHE_HOME"]
```

Add `"--mode", "auto"` to `args` to hide the footer inside `herdr-core` and show a compact footer outside it. `silent` and `compact` skip Git queries while preserving session reporting.

### Activity hooks (Protocol v2)

All five harnesses can emit canonical activity events (`shepherd.activity` label + rolling NDJSON log) without modifying `herdr-core`:

- **Claude Code**: wire `SessionStart`, `UserPromptSubmit`, `PreToolUse`, `PostToolUse`, `PostToolUseFailure`, `PermissionRequest`, `Notification`, `Stop`, and `SessionEnd` in `~/.claude/settings.json` to `shepherd hook claude <EVENT>`.
- **Antigravity CLI**: wire `SessionStart`, `PreInvocation`, `PreToolUse`, `PostToolUse`, and `Stop` in `~/.gemini/config/hooks.json` to `shepherd hook antigravity <EVENT>` (always emits `{}` on stdout for strict protojson parsing).
- **Codex**: wire `SessionStart`, `UserPromptSubmit`, `PreToolUse`, `PostToolUse`, `PostToolUseFailure`, `PermissionRequest`, `Stop`, `SessionEnd` in `~/.codex/hooks.json` (or `notify`) to `shepherd hook codex <EVENT>`.
- **Copilot CLI**: handled automatically by `~/.copilot/hooks/shepherd-status.json` installed via `install.sh --cli-only`.
- **OpenCode**: handled automatically by `~/.config/opencode/plugins/shepherd-session/tui.js` (and `shepherd hook opencode <EVENT>` for server event plugins).

### Quota probes (`shepherd usage`)

The sidebar checks active providers every minute and checks again when you switch to a provider with no reading. For Claude, Codex, Copilot and OpenCode, it runs `shepherd usage <provider>` on the machine holding the login. A usable terminal report less than ten minutes old saves a query unless a quota window has reset.

After a successful query, Shepherd checks again after five minutes or when a window resets, whichever comes first. After a failure, it retries after 1, 2, 4, 8, 16 and then 30 minutes while the provider remains active. **Refresh** skips the wait and also checks previously queried accounts.

### Can I turn off the status line?

Inside Herdr, `--mode silent` hides Shepherd's output but still runs the reporter. To stop that work, remove the status line integration. The pane then stops receiving session details such as model and context usage through that integration. Activity hooks and Chat run independently.

| Agent | What happens without the Shepherd status line |
| --- | --- |
| Claude Code | Quota comes from queries alone. You lose the prompt cache display and quota updates from API responses. |
| Codex | Sidebar quota still works. Removing the status line provider and its dedicated MCP server stops thread reports. |
| Copilot CLI | Sidebar quota still works. Keep the activity hooks for terminal status. |
| Antigravity CLI | Quota stops updating. Shepherd needs the status line report to read quota from the local language server. |
| OpenCode | No Shepherd status line is needed. The TUI plugin reports session details separately. |

## Command reference

| Command | Effect |
| --- | --- |
| `shepherd report` | Reads status line JSON from stdin and updates `shepherd.session` / `shepherd.quota` labels (5-minute dedup). |
| `shepherd statusline claude\|copilot\|antigravity [--mode ...]` | Forwards input to `report` inside `hc` and renders the chosen footer mode. |
| `shepherd chat codex\|opencode\|copilot\|antigravity` | Starts a new conversation in the current Herdr terminal. |
| `shepherd chat acp -- PROGRAM [ARGS...]` | Launches another ACP v1 agent over stdio. |
| `shepherd statusline codex [--mode silent\|compact\|full\|auto]` | Serves Codex's status line over stdio MCP. |
| `shepherd hook claude\|copilot\|antigravity\|codex\|opencode EVENT` | Translates native harness hooks into canonical v2 events (`copilot` also emits OSC 7501). |
| `shepherd event emit\|list\|state ...` | Appends or reads per-terminal canonical v2 NDJSON events and `shepherd.activity` state. |
| `shepherd act <terminal> respond\|prompt\|cancel\|handoff ...` | Executes a structured action (`hc keys` / `hc send` / `hc interrupt` / `shepherd.handoff`). |
| `shepherd usage claude\|codex\|copilot\|opencode` | Reads local credentials and queries the provider usage endpoint as JSON. |
| `shepherd open overview\|swarm` | Sends `shepherd-workspace.overview` or `shepherd-workspace.swarm` to Herdr App. |
