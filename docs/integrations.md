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

Use the [hooks](#activity-hooks-protocol-v2) below for the sidebar and pane headers. You can skip both optional footer sections. When upgrading from 2.1, remove any custom calls to `shepherd report`. The command and the `shepherd.quota` terminal label have been removed. Update the app and CLI together, including the installed OpenCode plugin.

| Harness | Auto-installed by `install.sh --cli-only` | Manual configuration |
| --- | --- | --- |
| **Claude Code** | `~/.local/bin/shepherd` | Configure the [hooks](#activity-hooks-protocol-v2) below |
| **Antigravity CLI** | `~/.local/bin/shepherd` | Configure the [hooks](#activity-hooks-protocol-v2) below |
| **Copilot CLI** | `~/.local/bin/shepherd` + `~/.copilot/hooks/shepherd-status.json` (when `~/.copilot` or `$COPILOT_HOME` exists) | Restart Copilot CLI |
| **Codex** | `~/.local/bin/shepherd` | Configure the [hooks](#activity-hooks-protocol-v2) below |
| **OpenCode** | `~/.local/bin/shepherd` + `~/.config/opencode/plugins/shepherd-session/tui.js` (when `~/.config/opencode` exists) | Restart OpenCode TUI |

### Optional footers for Claude Code, Antigravity, and Copilot CLI

`shepherd statusline <agent> --mode auto` reads JSON from stdin and draws a footer. It only renders the footer.

- Inside `herdr-core`: `auto` draws prompt cache status for Claude (`cache` mode) and stays silent for Antigravity and Copilot.
- Outside `herdr-core`: `auto` selects `compact` (`project · branch | model | N% · –`). The footer input does not provide a reading time, so `–` is shown.
- Explicit modes: `silent`, `compact`, `full` (adds effort and cost), and `cache` (Claude only, skips Git).

### Chat servers

Install the updated Shepherd CLI on the Mac or Linux agent machine and the updated mod on the viewing computer. Sign in with the agent's regular CLI first. [Start a server session](workspace.md#start-a-server-session) inside a Herdr terminal. Chat does not require hooks or a status line.

Shepherd launches `codex app-server --listen stdio://`, `opencode acp`, `copilot --acp` or `agy acp`. Check the installed CLI's help if the command is unavailable. Codex supports command approvals in Chat. File edit approvals, network permissions and interactive questions return an unsupported request error.

For another [ACP v1](https://agentclientprotocol.com/protocol/v1/initialization) agent, run `shepherd chat acp -- PROGRAM [ARGS...]`. For example, `shepherd chat acp -- opencode acp` launches OpenCode. Shepherd starts the program directly in the current folder. It must speak newline-delimited JSON-RPC over stdio. Chat does not provide client-side file or terminal operations. If an agent only offers persistent permissions, Chat cancels that request.

### Optional Codex footer

For the Codex terminal status line, merge the following into `~/.codex/config.toml` (runs natively on Node.js, no Python required):

```toml
[features]
tui_extensions_statusline = true

[tui]
status_line_provider = { server = "shepherd-statusline", tool = "statusline" }

[mcp_servers.shepherd-statusline]
command = "shepherd"
args = ["statusline", "codex"]
env_vars = ["HC_TERMINAL_ID"]
```

Add `"--mode", "auto"` to `args` to hide the footer inside `herdr-core` and show a compact footer outside it. `silent` and `compact` skip Git queries. The default is `full`. It shows context used and the quota left for each reported window.

### Activity hooks (Protocol v2)

All five harnesses can emit canonical activity events (`shepherd.activity` label + rolling NDJSON log) without modifying `herdr-core`:

- **Claude Code**: wire `SessionStart`, `UserPromptSubmit`, `PreToolUse`, `PostToolUse`, `PostToolUseFailure`, `PermissionRequest`, `Notification`, `Stop`, and `SessionEnd` in `~/.claude/settings.json` to `shepherd hook claude <EVENT>`.
- **Antigravity CLI**: wire `SessionStart`, `PreInvocation`, `PreToolUse`, `PostToolUse`, and `Stop` in `~/.gemini/config/hooks.json` to `shepherd hook antigravity <EVENT>` (always emits `{}` on stdout for strict protojson parsing).
- **Codex**: wire `SessionStart`, `UserPromptSubmit`, `PreToolUse`, `PostToolUse`, `PostToolUseFailure`, `PermissionRequest`, `Stop`, `SessionEnd` in `~/.codex/hooks.json` to `shepherd hook codex <EVENT>`.
- **Copilot CLI**: handled automatically by `~/.copilot/hooks/shepherd-status.json` installed via `install.sh --cli-only`.
- **OpenCode**: handled automatically by `~/.config/opencode/plugins/shepherd-session/tui.js` (and `shepherd hook opencode <EVENT>` for server event plugins).

The hooks publish session details alongside activity. Codex `notify` alone only reports turn completion. The OpenCode TUI plugin calls `shepherd hook opencode session.updated` once when the displayed session or its activity changes. If a transcript is unavailable, the pane can only show what the hook supplied. Details update on the next hook after a complete record is written.

| Agent | Session details |
| --- | --- |
| Claude Code | The hook supplies the context limit. The latest assistant message supplies input and cache counts. After compaction, usage stays blank until the next response. |
| Codex | Rollout records supply the model, effort, context usage and cumulative cache hit rate. The percentage excludes the fixed 12,000-token baseline. |
| Copilot CLI | The hook's session ID selects `session-state/<id>/events.jsonl` under `COPILOT_HOME` or `~/.copilot`. Context compares the latest input with the prompt limit. |
| Antigravity CLI | Planner responses supply token counts. A model suffix can identify effort. Without a context limit, the percentage stays blank. |
| OpenCode | The TUI plugin reports the displayed session's model, variant and usage. |

Except for Codex, cache percentages describe the latest recorded request. A harness footer may show a session average instead.

Hooks use explicit Fast and Thinking switches when available. Otherwise Shepherd checks the latest response for Claude speed, Codex service tier and evidence of reasoning. OpenCode uses its reasoning token count. A missing signal leaves the indicator off. Some Codex versions omit the service tier from rollouts, so the pane can miss Fast even when the native footer shows it.

Context reading times come from transcript timestamps, or the OpenCode assistant message's completion time. When the source does not include a time, Shepherd displays `–`; it does not treat the next hook as a fresh reading.

### Pull requests and CI

The Workspace mod reads Git status in each checkout, even in a plain shell. For a GitHub.com or GitLab.com `origin`, sign in to `gh` or `glab` on the machine with the checkout. Shepherd uses that CLI to look up the open pull or merge request, review status and checks. Without an open request it looks for the latest branch run or pipeline. The CLI must be on the machine's PATH. Local Git status works without it.

Lookups share a five-minute cache by machine, repository and branch. Missing tools, unsupported remotes and failed requests leave the review information blank. A `shepherd.ci` label overrides provider CI for that terminal.

### Quota probes (`shepherd usage`)

The sidebar checks active providers every minute and checks again when you switch to a provider with no reading. For all five providers it runs `shepherd usage <provider>` on the machine holding the login. Terminals running the same provider on one machine share a reading from that machine’s CLI login.

Antigravity requires a version of `agy` that supports `agy usage --json`. Shepherd reads the remaining fraction and optional reset time for each quota bucket in `command.data.groups`. If no usable buckets are available, it falls back to the rounded English table. The sidebar groups these readings by machine because the response has no account ID.

After a successful query, Shepherd checks again after five minutes or when a window resets, whichever comes first. After a failure, it retries after 1, 2, 4, 8, 16 and then 30 minutes while the provider remains active. **Refresh** skips the wait and also checks previously queried accounts.

### Can I turn off the status line?

Yes. When upgrading, update the CLI and the viewing app, then configure the hooks above. If you previously used only a status line, the pane needs the hooks to keep receiving session details.

Remove the Shepherd status line command from your agent settings to skip launching it. For Codex, remove the Shepherd `status_line_provider` and its dedicated `[mcp_servers.shepherd-statusline]` block. Restart the agent when you are ready. To keep the command configured but hide its output, use `--mode silent`. The harness still runs the command in that mode.

## Command reference

| Command | Effect |
| --- | --- |
| `shepherd statusline claude\|copilot\|antigravity [--mode ...]` | Renders the chosen footer mode. |
| `shepherd chat codex\|opencode\|copilot\|antigravity` | Starts a new conversation in the current Herdr terminal. |
| `shepherd chat acp -- PROGRAM [ARGS...]` | Launches another ACP v1 agent over stdio. |
| `shepherd statusline codex [--mode silent\|compact\|full\|auto]` | Serves Codex's status line over stdio MCP. |
| `shepherd hook claude\|copilot\|antigravity\|codex\|opencode EVENT` | Reports session details and translates native hooks into v2 events (`copilot` also emits OSC 7501). |
| `shepherd event emit\|list\|state ...` | Appends or reads per-terminal canonical v2 NDJSON events and `shepherd.activity` state. |
| `shepherd act <terminal> respond\|prompt\|cancel\|handoff ...` | Executes a structured action (`hc keys` / `hc send` / `hc interrupt` / `shepherd.handoff`). |
| `shepherd usage claude\|codex\|copilot\|opencode\|antigravity` | Queries the signed-in provider and prints JSON. |
| `shepherd open overview\|swarm` | Sends `shepherd-workspace.overview` or `shepherd-workspace.swarm` to Herdr App. |
