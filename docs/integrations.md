# Agent setup and CLI

[Home](../README.md) · [Data reference](data.md) · [Architecture](architecture.md)

Install the [CLI](../README.md#install) where the agent runs. For a remote agent, run the following checks in its terminal on the remote machine.

```sh
command -v shepherd hc jq
shepherd --help
test -n "$HC_TERMINAL_ID" && echo "Inside herdr-core"
```

If the last command prints nothing, open a terminal in herdr-core before testing reports. Outside herdr-core, the reporter exits quietly.

## Choose your agent

### Claude Code and Antigravity

For Shepherd's complete status line, set the agent's status line command to one of these:

| Agent | Command | Inside herdr-core |
| --- | --- | --- |
| Claude Code | `shepherd statusline claude --mode auto` | Cache hit percentage, cold state and expiry time. |
| Antigravity | `shepherd statusline antigravity --mode auto` | No footer text. |
| Copilot CLI | `shepherd statusline copilot --mode auto` | No footer text. |

These commands read one JSON object from stdin and default to `auto`. Outside herdr-core, all three show the project, branch, model and context. Inside it, every mode forwards the original input to the bundled reporter asynchronously. Use `silent` for no text, `compact` for project/model/context, or `full` to add effort and cost when supplied. Claude also accepts `cache`. The `silent` and `cache` modes skip Git. Each command's `--help` lists its modes. Claude Code still reserves a status line row when its command prints nothing.

To keep your existing footer, pass a copy of its input to Shepherd. If your script already reads stdin into `input`, keep that read and add only the second line. Continue drawing your usual footer.

```sh
input=$(cat)
command -v shepherd >/dev/null && { printf '%s' "$input" | shepherd report >/dev/null 2>&1 & }
```

Claude Code supplies rate limits when available. Antigravity supplies per-model quotas. Shepherd prefers the running Antigravity language server's grouped limits when available. It also splits names such as `Gemini 4 Neon (Medium)` into model and effort.

The Antigravity integration looks for local connection details in processes started by the agent. It caches the address and CSRF token in a file with mode `0600` under `$XDG_CACHE_HOME/shepherd` or `~/.cache/shepherd` and uses them only on localhost. Treat this cache as private.

### Codex

Shepherd includes an experimental status line provider for Codex 0.177 and later. It needs Python 3 on the Codex machine. Merge these settings into `~/.codex/config.toml`. If a section already exists, add its keys under that heading once.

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

The provider draws the footer and reports the model, reasoning effort, context and cache usage. To switch back, use `/statusline` and choose Codex's own provider.

The default `full` mode keeps the project, Git, model, context and limit display. Add `"--mode", "auto"` to `args` to hide the footer inside herdr-core and show a compact model, effort and context display outside it. You can also select `silent` or `compact` explicitly. Both skip Git queries and keep session reporting and deduplication inside herdr-core. Reinstalling Shepherd preserves the mode in your Codex configuration.

### OpenCode

For OpenCode 2.x, the installer copies the [session plugin](../opencode/plugins/shepherd-session) when `~/.config/opencode` exists. Start a new OpenCode TUI to load it. Each TUI checks its displayed session every two seconds so terminals sharing one server can report different conversations.

### Copilot CLI

When `~/.copilot` or the configured `COPILOT_HOME` exists, the installer copies the [hook configuration](../copilot/hooks/shepherd-status.json). If you installed Copilot or OpenCode after Shepherd, rerun `sh install.sh --cli-only`.

Copilot hooks mark work as started, blocked on permission or idle. A watcher checks the terminal every two seconds during work to detect cancellation. Copilot's status line carries no quota, so usage comes from the signed-in machine.

## Read usage

Click the sidebar quota to open **Usage**. A bar shows the percentage **left**. Its tick shows how much time remains in the window. A bar shorter than the time marker suggests you may run out before the reset.

- **Most urgent** weighs remaining quota against elapsed time. Click a warning for the source and details.
- **Awaiting update** means the window reset and Shepherd needs a new reading.
- **No limits reported** means the provider supplied no usable windows.
- **Refresh usage** checks running providers and previously seen logins on their last machine. Requests already in progress are reused. A failed refresh keeps the previous reading and timestamp. Hover over the failure count for details.

Background checks cover running providers. If a report is stale, the machine holding the login can query the provider with `curl` and `jq`. Antigravity updates only through the reporter. OpenCode Go also needs `sqlite3` or Python 3. If the OpenCode login expired, open OpenCode to renew it.

[Usage](../shared/usage.js) reads local sign-in data for Claude, Codex, Copilot or OpenCode. Provider endpoints are undocumented and can change. Connected clients can see account details included in [terminal labels](data.md#quota). Keep credentials, local caches and raw account data out of issue reports.

## Command reference

| Command | Where to run it | Effect |
| --- | --- | --- |
| `shepherd report` | Agent's status line | Reads one JSON object from stdin and updates terminal labels. Identical input skips writes for five minutes. |
| `shepherd statusline codex [--mode silent\|compact\|full\|auto]` | Codex configuration | Serves the footer over standard input and output; defaults to `full`. |
| `shepherd statusline claude\|copilot\|antigravity [--mode auto\|silent\|compact\|full]` | Agent's status line command | Reads JSON, reports inside herdr-core and draws the selected footer; defaults to `auto`. Claude also accepts `cache`. |
| `shepherd hook copilot EVENT` | Copilot hook | Processes the named event and its input. |
| `shepherd handoff ID TITLE` | Sending terminal | Records a handoff on another terminal on the same core. Use a local ID such as `t7`. |
| `shepherd open overview` | Viewing computer | Opens Raven's Rest if installed. Otherwise the command does nothing. |
| `shepherd open swarm` | Viewing computer | Toggles the Maestro sidebar without changing Project or Preview. If Maestro is missing, shows an installation hint. |

The [dispatcher](../bin/shepherd) lives in `~/.local/bin`. Its helpers live in `~/.local/bin/.shepherd-libexec`. Existing configurations can keep using `shepherd-report`, `shepherd-codex-statusline`, `shepherd-copilot-status` and `shepherd-handoff`.

## Check an installation

The [installer](../install.sh) copies the layout and mods into `~/.config/herdr-app`. When merging shortcuts, Shepherd's values win for matching keys. Each replacement updates the file's `.bak` copy.

To inspect the files without changing your active setup, run this from the repository root. Setting `COPILOT_HOME` keeps an existing override from pointing outside the temporary directory.

```sh
target=$(mktemp -d)
SHEPHERD_TARGET="$target" COPILOT_HOME="$target/.copilot" sh install.sh
"$target/.local/bin/shepherd" --help
```
