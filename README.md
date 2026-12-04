# Shepherd

Shepherd is a layout and a set of mods for Herdr App, with the helper scripts that let coding agents report their status, session and quota to herdr-core.

## Installation

```sh
git clone https://github.com/progamesigner/shepherd.git
sh shepherd/install.sh
```

This will copy the Shepherd layout and its mods into `~/.config/herdr-app`, merge its keys into `~/.config/herdr-app/keys.json` (needs `jq`), and copy `shepherd-report`, `shepherd-handoff` and `shepherd-copilot-status` into `~/.local/bin`. Files already there are backed up as `*.bak` and replaced. Mods removed from this repository are not removed from an existing install. Set `SHEPHERD_TARGET` to install under another directory than `$HOME`.

## Layout and mods
The **Shepherd** layout has the Workspace list, then Quota in the sidebar, and the tab bar opens Files, Changes and Graph on the right:

| Mod | What it does |
| --- | --- |
| `workspace-agents` | Workspace list: Agents and Spaces in one. Grouped by space, each space header shows its avatar, name and git, then **+** (new tab) and a fold chevron; folded, it shows how many agents and terminals it hides. Under it, every pane of its tabs: agents as before (tab name, `shepherd.pane-name`, title, pull request, snooze), plain terminals as a simpler row of the same height (tab name, program and folder). Hovering a row puts a pin button over its icon. Right-click a row for its tab's menu (the same menu as the tab bar's), which is where closing lives. Pinned rows sit in a Pinned section on top and also stay in their space. Priority sort lists agents by urgency, then a Terminals section. |
| `shepherd-quota` | The focused agent's subscription quota (Claude Code, Codex, Copilot, OpenCode Go and Antigravity): what is left of its first two windows. Click for every account. |
| `shepherd-pane` | Pane header (clone of Herdr's `pane`) with model, effort, prompt cache hit and pull request. |
| `shepherd-tabs` | Tab bar (clone of Herdr's `tabs`) with Graph and Office buttons. A dragged tab dims and an accent line marks where it will land. |
| `shepherd-office` | Office: every machine's spaces and terminals on one map, each agent drawn as its program's icon. Click one for what it is doing and a shortcut to it. |
| `reviewer` | [vytasgavelis/herdr-reviewer](https://github.com/vytasgavelis/herdr-reviewer) at `424ca3e`, in place of Changes. MIT. |
| `git-graph` | [rabeeh-ta/herdr-git-graph](https://github.com/rabeeh-ta/herdr-git-graph) at `b70e795`, with its update check off (`CHECK = false`). MIT. |

Snooze an agent from its row (1 hour, tonight or tomorrow morning). It wakes when the time is up, or earlier when it needs you or finishes.

## Office

Open **Office** beside the new-tab button. Machines, then their spaces, take room in proportion to how many terminals they hold. Each agent is its program's icon (Claude Code, Codex, Copilot and so on): it hops while working, shakes with a flashing **!** when it needs you, dozes when idle and shows **✓** when it finished unseen. Plain terminals show as **$** screens. **Hidden terminals** holds those running in herdr-core without a space, which Herdr's sidebar does not show. A few terminals get cards with their name and latest activity; many shrink to colored squares.

A red border marks two agents working in the same folder or worktree, where they can overwrite each other. An hourglass or amber border marks an agent working 45 minutes with no state change. Beside each machine and space name, **! n** counts agents that need you and **⚠ n** agents sharing a checkout; click either to open the longest wait or the first clash. Clicking a terminal opens its details next to it, with **Go to terminal**, **Peek**, **End** and its parent. A terminal without a pane, such as a hidden one, shows **Open in tab** instead of Go. **End** asks once more before it ends the terminal and its sub-agents. Enter goes and `p` peeks; Esc closes the details, then the dialog.

A child with a confirmed launch message gets a delivery from its parent. For later handoffs on the same core, the sender can record a successful delivery with `shepherd-handoff t7 "Review the migration"`. Call it after the task has reached the recipient. Install the helper on the sending machine. The recipient keeps the latest short title in its terminal labels. When a delivery arrives while Office is open, the sender's icon carries a letter across the map to the recipient.

## Status line

`shepherd-report` copies an agent's status line data onto its herdr-core terminal, so Herdr App sees it for every connected machine. Call it from the status line script after reading stdin:

```sh
command -v shepherd-report >/dev/null && { printf '%s' "$input" | shepherd-report >/dev/null 2>&1 & }
```

It needs `jq` and `hc`, does nothing outside herdr-core, and writes labels only when a value changes (or every 5 minutes for the quota). Claude Code (`rate_limits`) and Antigravity CLI (`quota` buckets) report quota this way; Copilot CLI's status line carries none. For Antigravity, `shepherd-report` prefers its local language server's quota summary (`RetrieveUserQuotaSummary`, per model group, with 5h buckets on paid tiers): agy hands the server's address and CSRF token only to the commands it runs for its agent, so `shepherd-report` looks for them in the environment of that agy's descendants (found through `hc get`), keeps them in `~/.cache/shepherd/agy-ls-<pid>` (mode 0600) until that agy exits, and sends them only to `localhost`. Until a command has run, the status line's numbers are used.

When no label is fresh, `shepherd-quota` asks the machine holding the login. On that machine, `curl` calls the provider's own usage endpoint, so the token never leaves it. These endpoints are undocumented and may change: `api.anthropic.com/api/oauth/usage` for Claude (reads `~/.claude/.credentials.json`, or the macOS Keychain) `chatgpt.com/backend-api/wham/usage` for Codex (reads `~/.codex/auth.json`), `api.github.com/copilot_internal/user` for Copilot (reads Copilot CLI's `~/.copilot/config.json`, else OpenCode's Copilot login, else `gh auth token`), and `opencode.ai/zen/go/v1/usage` for OpenCode Go (reads the OpenCode Console sign-in from `opencode.db`, with `sqlite3` or `python3`; an expired sign-in is refreshed by opening OpenCode). Antigravity has no fallback: its numbers come only from its status line. This needs `curl` and `jq` on that machine.

## Copilot CLI status

Claude Code, Codex, Antigravity CLI and OpenCode (2.1 and later) tell herdr-core what they are doing with OSC 7501, so Herdr App knows them as agents. Copilot CLI does not yet ([github/copilot-cli#5320](https://github.com/github/copilot-cli/issues/5320)), so `shepherd-copilot-status` does it from Copilot's hooks: `install.sh` puts `shepherd-status.json` in `~/.copilot/hooks` when that directory exists. Prompts and tools report working, permission prompts blocked, the end of a turn idle. A cancel fires no hook, so while Copilot is working or blocked, a watcher reads the screen (`hc read`) every 2 seconds and reports idle when a new "cancelled by user" line appears. Outside herdr-core it does nothing.

## Labels

Shepherd keeps its state on herdr-core terminal labels, so every Herdr client sees the same:

| Label | Written by | Value |
| --- | --- | --- |
| `shepherd.tab-name` | An agent, on request: `hc label "$HC_TERMINAL_ID" 'shepherd.tab-name=Short task name'` | Renames the terminal's tab (up to 80 characters), then is cleared. `herdr.tab-name` is still accepted. |
| `shepherd.space-name` | An agent or a script, on a terminal started with `hc`: `hc run --label 'shepherd.space-name=swag-server' ...` | Puts the terminal in the space with that name on its machine, making the space when there is none, by setting `herdr.space`; then is cleared. Herdr hides `hc` terminals without `herdr.space`. |
| `shepherd.pane-name` | An agent or you: `hc label "$HC_TERMINAL_ID" 'shepherd.pane-name=api'` | Shown after the tab's name. `shepherd.pane-name=` removes it. |
| `shepherd.session` | `shepherd-report` | JSON: `model`, `effort`, `thinking`, `fast`, `ctx`, `cache` and `pr` (`n`, `url`, `state`, `kind`). |
| `shepherd.quota` | `shepherd-report` | JSON: `provider`, `account` (`id`, `email`, `org`), `five_hour` and `seven_day` (`used` %, `resets` epoch seconds) and `at`. Antigravity's has `source`, `plan` and `windows` (`id`, `used` %, `resets` ISO time, and from the language server `group` and `window`) in place of the two windows. |
| `shepherd.snooze` | `workspace-agents` | JSON: `until` (epoch ms), `from` (the status when snoozed) and `at`. |

Shepherd also reads `herdr.pinned` (Herdr's pins), and keeps the fallback quota in the app's shared `shepherd.quota` value.

