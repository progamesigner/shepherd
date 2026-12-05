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
| `shepherd-tabs` | Tab bar (clone of Herdr's `tabs`) with a Graph button. A dragged tab dims and an accent line marks where it will land. |
| `shepherd-overview` | Overview: every machine's spaces and agents as cards, each agent drawn as its program's icon. Open an agent to message it, its sub-agents, or start a new sub-agent. |
| `reviewer` | [vytasgavelis/herdr-reviewer](https://github.com/vytasgavelis/herdr-reviewer) at `424ca3e`, in place of Changes. MIT. |
| `git-graph` | [rabeeh-ta/herdr-git-graph](https://github.com/rabeeh-ta/herdr-git-graph) at `b70e795`, with its update check off (`CHECK = false`). MIT. |

Snooze an agent from its row (1 hour, tonight or tomorrow morning). It wakes when the time is up, or earlier when it needs you or finishes.

## Overview

Open **Overview** with the grid button at the bottom of the sidebar, between the machine menu and Settings. It fills the window; Esc or **Close** goes back. Each machine gets a column of space cards, in the sidebar's order: machines, then spaces, then agents by tab, with **Hidden terminals** last. Machines with nothing going on fold into a row of **Quiet machines** you can click open. Offline machines show there too. A column wide enough for two 340 px cards stacks them in two masonry columns, each card going to the shorter one, so a column has no gaps.

Each agent is its program's icon (Claude Code, Codex, Copilot and so on). It moves only in the seconds after its state changes (a hop when it starts working, a shake when it starts waiting on you), then holds still, so what moves is what just changed. A tag at its upper right shows **!** when it needs you, a green dot while it works, **✓** when it finished unseen, or **z** when idle. Colors keep one meaning each: amber needs your decision, red is broken or stuck (errors, out of quota, a shared checkout), green works, blue is done; levels, git and selection stay neutral. A thin bar under each machine's name shows its agents' states in those colors. An agent idle for over 30 minutes, without sub-agents, shrinks to a faint face in a row at the bottom of its card ("3 idle"); hover for its name, click to open it. Plain terminals show as **$** screens. Sub-agents in the same space hang off a line to the right of their parent, and open into a tree under it; a handoff runs an envelope along that line and makes the receiver's outline pulse, on the card and in the drawer's tree. Overview looks again every 2 seconds, so a handoff shows within moments, and one from the minute before you open it shows too; a quiet machine opens while one lands. **Hidden terminals** holds those running in herdr-core without a space, which Herdr's sidebar does not show. The filters at the top keep only agents that need you, are working, share a checkout with another working agent, or are hidden.

On the right, when Overview was off screen for over a minute, **While you were away** lists each agent whose state changed in that time, oldest first, with when and what (started working, finished, asks you, ran out of quota, hit an error); click one to open it, or × to put the list away. Below it, **Quota** lists every account `shepherd-quota` knows, the one that runs out first on top: what each window has left, a tick where its time stands (a bar shorter than the tick runs out before it resets), when it resets, and the agents drawing on it. Click an account to dim every agent but its own; Esc or a second click lets go. The drawer takes the rail's place, widening into it. An account under a fifth also shows as a red **Quota** pill in the header at all times; click it to light up that account's agents.

Right-click an agent for a menu: open it, go to its terminal, peek, start a terminal or any installed agent in its space (as a new tab, leaving Overview where it is), interrupt it, rename its tab, or end it (asking once more). Right-click a space's name to start a terminal or an agent there, rename the space, or close it (asking once more), and a machine's name (or a quiet machine) to start a new space on it: type its folder or pick one its agents work in (empty: its home), then start it with a terminal or an agent. Renaming happens in place; Enter saves, and an empty name goes back to the default. Click an agent to open it in a drawer on the right, beside the cards, which stay where they are. Its header shows where it runs, and on the right its model and thinking effort (**⚡** in fast mode) over a bar for the context it has left (from `shepherd.session`; hover it for the percentage), red below a fifth, and under it its account's first two quota windows. Under the header, a strip shows its state, then on its right the checkout's git (`git status`, refreshed every 10 seconds): branch, commits ahead or behind, how many files changed or clean, not pushed, a shared checkout, and its pull request, which opens on click, and last, while agents wait on you, **‹** / **›** buttons to step through them (or **Next waiting ›**). A colored edge on the left shows the checkout: green clean, amber changed, red shared. Below that is its last message (`hc read`, refreshed every few seconds): its last reply from the screen, as paragraphs, without the screen's hints. When it waits on a numbered choice, such as a permission prompt, each choice is a row with its description, the recommended one marked, and digit keys press them (`hc keys`). A menu without numbers, such as Claude Code's folder trust prompt, works the same: its choices get numbers, and choosing one moves the cursor there and presses Enter. A form's questions show as steps above it. When it ran out of quota (Codex's "You've hit your usage limit", Claude Code's "usage limit reached"), the strip says **Out of quota** in red, and a red box above its last message says when it can work again, shows its account's windows, and offers **Forward…** to hand its work on; its card says **Out of quota** with the reset when its account is spent. Other errors read **Error**, not **Waiting on you**. A question's **Type something** choice is the reply box (**Answer** picks it, then types your words), and **Chat about this** is a link under the choices. The reply box stays at the bottom of the drawer and sends text to the agent, its parent or each of its sub-agents (`hc send`), or starts a new sub-agent under it from one of the machine's `hc` templates, picked from a dropdown that shows each one's description (`hc run --parent`). **Forward…** sends it to any other agent you pick by name, space or machine, with the open agent's last screen after your note; on the same core the recipient also records the handoff, so Overview shows it arriving. Answering an agent that waited on you moves on to the next one (**Send & next**); **N** jumps to the one that has waited longest, and **J** / **K** step through the rest. **Go to terminal** (or **Open in tab** for a terminal without a pane), **Peek**, **Interrupt** and **End** sit at the bottom; **End** asks once more and ends the sub-agents too. Esc closes the drawer, then lets go of an account, then closes Overview.

When a delivery arrives while Overview is open, the recipient shows it for a few seconds. A child with a confirmed launch message counts as a delivery from its parent. For later handoffs on the same core, the sender can record one with `shepherd-handoff t7 "Review the migration"` after the task has reached the recipient. Install the helper on the sending machine.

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

Shepherd also reads `herdr.pinned` (Herdr's pins), and keeps the fallback quota in the app's shared `shepherd.quota` value. `shepherd-quota` shares every account, with the terminals drawing on it, as `shepherd.quota.accounts` for Overview, since mods cannot import each other's files.

