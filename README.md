# Shepherd

Shepherd is a layout and a set of mods for Herdr App, with the helper scripts that let coding agents report their status, session and quota to herdr-core.

## Installation

```sh
git clone https://github.com/progamesigner/shepherd.git
sh shepherd/install.sh
```

The installer copies the layout and mods to `~/.config/herdr-app` and merges shortcuts into `keys.json` when `jq` is available. It installs `shepherd` in `~/.local/bin`, with its helpers in `~/.local/libexec/shepherd`. Existing files get a `.bak` copy. The installer leaves other mods in place. Set `SHEPHERD_TARGET` to try the installation under a different home directory.

Use `sh install.sh --cli-only` on a machine running agents. This includes the Copilot hooks and OpenCode plugin when their directories exist. Use `sh install.sh --app-only` on a machine that only displays Herdr. With no flag you get both.

| Command | When to use it |
| --- | --- |
| `shepherd report` | Pipe an agent's status line JSON to stdin. |
| `shepherd statusline codex` | Serve the Codex footer over stdio. |
| `shepherd hook copilot EVENT` | Report a Copilot hook event. |
| `shepherd handoff ID TITLE` | Record a delivered task on a terminal on the same core. |
| `shepherd open overview` | Open Raven's Rest or the built-in Overview in the active Shepherd layout. |
| `shepherd open swarm` | Open Maestro in the active Shepherd layout. |

The installer keeps `shepherd-report`, `shepherd-codex-statusline`, `shepherd-copilot-status` and `shepherd-handoff` available for existing configurations.

## Layout and mods
The **Shepherd** layout has the Workspace list, then Quota in the sidebar, and the toolbar opens Project or Preview on the right. A tab with one pane has no pane header (unless the layout's **Single pane header** option shows it), so the toolbar carries it: the tab's name, its branch with commits ahead and behind and changed files, its pull request, the folder in the middle, and on the right the agent's context and tight quota windows. Hover them for the model, thinking level, fast mode, cache hits and every quota window. Split the tab to see them in each pane header instead.

| Mod | What it does |
| --- | --- |
| `workspace-agents` | Workspace list: Agents and Spaces in one. Grouped by space, each space header shows its avatar, name and git (branch, ↑ahead ↓behind, ±uncommitted changes), then **+** (new tab) and a fold chevron; folded, it shows how many agents and terminals it hides. Under it, every pane of its tabs: agents as before (tab name, `shepherd.pane-name`, title, badge, snooze), plain terminals as a simpler row of the same height (tab name, program and folder). Hovering a row puts a pin button over its icon. Right-click a row for its tab's menu, which is where closing lives. Pinned rows sit in a Pinned section on top and also stay in their space. Priority sort lists agents by urgency, then a Terminals section. |
| `shepherd-quota` | The focused agent's subscription quota (Claude Code, Codex, Copilot, OpenCode Go and Antigravity): what is left of its first two windows. Click for every account. |
| `shepherd-pane` | Pane header (clone of Herdr's `pane`) with the pane's name (double-click or the pencil renames it), its terminal id (double-click copies the address for `hc`), model, effort, prompt cache hit, pull request and a context bar, red with **⚠** from 80%. A quota window with under 30% left shows beside it. Hover the bar for tokens used of the model's window, where Claude Code will auto-compact, the model and the account's first two quota windows (what is left, a tick where its time stands, when it resets or, at its pace, runs out). |
| `shepherd-tabs` | The toolbar shows the current space and tab. The chevron on the right switches tabs in this space, including viewers; drag to reorder in the picker. Right-click the tab name for the tab menu. Project, Preview and Chat stay on the right. |
| `shepherd-overview` | Overview: every machine's spaces and agents as cards, each agent drawn as its program's icon. Open an agent to message it, its sub-agents, or start a new sub-agent. |
| `shepherd-project` | One panel for the focused pane's folder. On top: the repo (and the subfolder the pane is in), its branch with ahead and behind, and a **worktree** tag for a git worktree. Then **Files \| Changes \| History**. **Files** (clone of Herdr's `files`) has git built in: the focused pane's folder as a tree, each name colored by its `git status` with lines added and removed and its letter, folders adding up their new, modified and deleted paths and lines, ignored paths dimmed, links in italics with **↗** (red when the target is missing; hover for it).  A pane whose folder is gone (a removed worktree) shows its space's folder, saying so. Search covers folders not yet opened: git's files by default, the disk with **git** switched to **disk**, name matches first. Space or a double-click previews a file floating (it follows the selection while open), Enter or Ctrl-double-click opens it in a tab; arrows move and open folders, **/** searches, Esc backs out. Right-click (or the Menu key) to preview, open with the default app (a file on another machine is copied here first), reveal it, download a file on another machine to this computer's Downloads, copy its relative or absolute path, or send `@path` to the tab's agent (through the clipboard, then pasted there). Files drag into terminals. **Changes** is [vytasgavelis/herdr-reviewer](https://github.com/vytasgavelis/herdr-reviewer) at `424ca3e` (MIT): the diff for uncommitted work, the last commit or the whole branch, comments on lines sent to the agent, and commit. **History** is [rabeeh-ta/herdr-git-graph](https://github.com/rabeeh-ta/herdr-git-graph) at `b70e795` (MIT) with its update check off. |
| `shepherd-live` | Preview a web page or a simulator in the right panel. The monitor button opens it. |
| `shepherd-preview` | A read-only preview of one file, floating over the layout (1100×760, opened in the middle every time) or in its own tab: Markdown rendered (Preview \| Raw), JSON as a tree you open row by row (Tree \| Raw, with fold all), CSV and TSV as a table, pictures fitted to the window (on macOS, HEIC, AVIF, TIFF, PSD and JPEG 2000 too, turned into PNG with `sips`), PDF pages on macOS (the first 50, rendered with PDFKit), everything else as syntax-colored code; other binary files say there is no preview. It reloads when the file changes (watched here, looked at every 3 seconds on another machine). Esc closes a floating one, from it or from Files. **⋯** opens it in a tab, downloads a file on another machine to this computer's Downloads, opens it with the default app (a remote one is copied here first), reveals it in its folder (this computer only), or copies its path; a file without a preview offers the download and the default app in its place. Remote pictures and PDFs are copied into a hidden cache under the mod, and sent again only when their checksum there changes. |

Right-click a sidebar row to set, edit or clear a badge (up to 24 characters). For a split tab, right-click the individual pane. **Copy for agent** puts one line per terminal on the clipboard with its task name, address and folder. You can also copy just the addresses or folders. Shared folders appear once.

Each row shows one badge. A custom badge takes priority, followed by the issue, PR or MR with CI status, standalone CI, preview link, changed file count and worktree. Git details come from the existing cache for the same machine and folder. A script or agent supplies issue, CI and preview labels. A preview URL must be reachable from the computer running Herdr.

Snooze an agent from its row (1 hour, tonight or tomorrow morning). It wakes when the time is up, or earlier when it needs you or finishes.

## Preview

Each space remembers whether Preview is open. While open, the panel follows the focused terminal and remembers its choices. Pin the preview to hold it while switching panes. A `shepherd.preview` label can supply a URL or a running device such as `{"platform":"ios","target":"otter"}`. Localhost URLs load on the terminal's machine. Public URLs wait for Enter or Refresh. Switching panes never starts a device.

The monitor button opens a panel of screenshots. **Web** takes an HTTP or HTTPS URL. Choose Local for pages reachable from this computer, or choose a connected machine and enter its localhost address. Press Enter or Refresh. Each capture uses a fresh browser profile. A remote page uses a temporary SSH tunnel to the selected port, so links to additional localhost ports may fail.

For **Android** or **iOS**, select the Mac, then choose **Start** to boot Pixel_36 or an iPhone simulator. **Refresh** captures a running device. **Live** requests a new frame every three seconds, skipping ticks while a capture is in progress. Closing Preview leaves the simulator running. While Preview is open, `herdr-app do shepherd-live.ios` and `herdr-app do shepherd-live.android` capture the selected Mac's running device.

The viewer needs Node.js on Herdr's PATH and Chrome or Edge for Web. Set `SHEPHERD_BROWSER` for another Chromium executable. Remote captures use OpenSSH with noninteractive authentication and known hosts. In `~/.config/herdr-app/preview-hosts.json` map the names `otter`, `raccoon` and any remote web machine names to SSH destinations, for example `{"otter":"dev@my-mac","pod":"ubuntu@dev-pod"}`. Missing entries use the name directly. The Mac needs Xcode or the Android SDK under Homebrew or `~/Library/Android/sdk`. The six most recent frames stay under `mods/shepherd-live/.cache` on the viewing computer.

## Independent screens

The grid button at the bottom of the sidebar and **Open Overview** in the command palette open Raven's Rest when the `ravens-rest` mod is installed. Otherwise they open the built-in Overview. The toolbar's **Agent Swarm** button and **Open Agent Swarm** in the palette open the `maestro` mod. Install these mods separately. Shepherd opens them in a dialog and leaves the current space's Project or Preview panel alone.

For a shortcut, bind `shepherd-tabs.overview` or `shepherd-tabs.swarm`. The corresponding CLI commands call `herdr-app do` on the viewing machine. They require a running Herdr App with Shepherd Tabs loaded.

See [Extending Shepherd](EXTENDING.md) for the screen registry, docked panels and data sources.

## Built-in Overview

Overview fills the window. Esc or **Close** goes back. Each machine gets a column of space cards, in the sidebar's order: machines, then spaces, then agents by tab, with **Hidden terminals** last. Machines with nothing going on fold into a row of **Quiet machines** you can click open. Offline machines show there too. A column wide enough for two 340 px cards stacks them in two masonry columns, each new card going to the shorter one; a card keeps its column while Overview is open, so one growing or shrinking never moves the others.

Each agent is its program's icon (Claude Code, Codex, Copilot and so on). It moves only in the seconds after its state changes (a hop when it starts working, a shake when it starts waiting on you), then holds still, so what moves is what just changed. A tag at its upper right shows **!** when it needs you, a green dot while it works, **✓** when it finished unseen, or **z** when idle. Colors keep one meaning each: amber needs your decision, red is broken or stuck (errors, out of quota, a shared checkout), green works, blue is done; levels, git and selection stay neutral. A thin bar under each machine's name shows its agents' states in those colors. An agent idle for over 30 minutes, without sub-agents, shrinks to a faint face in a row at the bottom of its card ("3 idle"); hover for its name, click to open it. Plain terminals show as **$** screens. A space card's header shows its checkout's ↑ahead, ↓behind and ±uncommitted changes, as the sidebar sees them. Sub-agents in the same space hang off a line to the right of their parent, and open into a tree under it; a handoff runs an envelope along that line and makes the receiver's outline pulse, on the card and in the drawer's tree. Overview looks again every 2 seconds, so a handoff shows within moments, and one from the minute before you open it shows too; a quiet machine opens while one lands. **Hidden terminals** holds those running in herdr-core without a space, which Herdr's sidebar does not show. The filters at the top keep only agents that need you, are working, share a checkout with another working agent, or are hidden.

On the right, when Overview was off screen for over a minute, **While you were away** lists every change of state in that time, oldest first (up to 30), with when and what (started working, finished, asks you, ran out of quota, hit an error), so one agent can show up several times, as in finished, then ran out of quota. An agent going back and forth between working and done stays one row until something else happens to it ("Worked 3 times, finished"; hover for when it started). `workspace-agents` logs these changes as they happen, keeping three days of them, and shares the log as `shepherd.events`; without it the list shows each agent's last change only. Click one to open it, or × to put the list away. Below it, **Quota** lists every account `shepherd-quota` knows, the one that runs out first on top: what each window has left, a tick where its time stands (a bar shorter than the tick runs out before it resets), when it resets (or, in red with **⌛**, when it runs out first at its pace over the last two hours, once it has used at least 2% over 10 minutes), and the agents drawing on it. Click an account to dim every agent but its own; Esc or a second click lets go. The drawer takes the rail's place, widening into it. An account under a fifth also shows as a red **Quota** pill in the header at all times; click it to light up that account's agents.

Right-click an agent for a menu: open it, go to its terminal, peek, start a terminal or any installed agent in its space (as a new tab, leaving Overview where it is), interrupt it, rename its tab, or end it (asking once more). Right-click a space's name to start a terminal or an agent there, rename the space, or close it (asking once more), and a machine's name (or a quiet machine) to start a new space on it: type its folder or pick one its agents work in (empty: its home), then start it with a terminal or an agent. Renaming happens in place; Enter saves, and an empty name goes back to the default. Click an agent to open it in a drawer on the right, beside the cards, which stay where they are. Its header gives the name the full width, with its machine, terminal id (click to copy its address) and space as tags under it and a link to its parent, if any; one line below shows its model and thinking effort (**⚡** in fast mode), a bar for the context it has left (from `shepherd.session`; hover for tokens), red below a fifth, then how many tokens are free, and its account's first two quota windows. Under the header, a strip shows its state, then on its right the checkout's git (`git status`, refreshed every 10 seconds): branch, commits ahead or behind, how many files changed (click to list them as a tree: each folder with how many changed under it and their lines, folded with a click, then its files with lines added and removed; click a file to preview it over Overview with `shepherd-preview`, Esc closes it) or clean, not pushed, a shared checkout, and its pull request, which opens on click, and last, while agents wait on you, **‹** / **›** buttons to step through them (or **Next waiting ›**). A colored edge on the left shows the checkout: green clean, amber changed, red shared. Below that is its last message (`hc read`, refreshed every few seconds): its last reply from the screen, as paragraphs, without the screen's hints. When it waits on a numbered choice, such as a permission prompt, each choice is a row with its description, the recommended one marked, and digit keys press them (`hc keys`). A menu without numbers, such as Claude Code's folder trust prompt, works the same: its choices get numbers, and choosing one moves the cursor there and presses Enter. A form's questions show as steps above it. Choices are read from Claude Code, Codex, Copilot and OpenCode (whose own-answer choice is **Type your own answer**). When it ran out of quota (Codex's "You've hit your usage limit", Claude Code's "usage limit reached", OpenCode's "Free usage limit reached" or "out of credits", Copilot's "exceeded your premium request allowance"), the strip says **Out of quota** in red, and a red box above its last message says when it can work again, shows its account's windows, and offers **Forward…** to hand its work on; its card says **Out of quota** with the reset when its account is spent. Other errors read **Error**, not **Waiting on you**. A question's **Type something** choice is the reply box (**Answer** picks it, then types your words), and **Chat about this** is a link under the choices. The reply box stays at the bottom of the drawer and sends text to the agent, its parent or each of its sub-agents (`hc send`), or starts a new sub-agent under it from one of the machine's `hc` templates, picked from a dropdown that shows each one's description (`hc run --parent`). **Forward…** sends it to any other agent you pick by name, space or machine, with the open agent's last screen after your note; on the same core the recipient also records the handoff, so Overview shows it arriving. Answering an agent that waited on you moves on to the next one (**Send & next**); **N** jumps to the one that has waited longest, and **J** / **K** step through the rest. The whole view works from the keyboard: **/** (or **Find**) searches every agent by name, space, machine, program or what it is doing, and ↑ / ↓ and Enter open one; ↑ / ↓ walk the agents on screen in reading order and ← / → jump between machines; **M** (or Shift+F10) opens the right-click menu of the open agent, where ↑ / ↓ and Enter pick an item; Enter moves to the reply box. Whatever the keys, the search or the away list picks scrolls into view. **?** (or the **?** button beside **Find**) shows every shortcut. **Go to terminal** (or **Open in tab** for a terminal without a pane), **Peek**, **Interrupt** and **End** sit at the bottom; **End** asks once more and ends the sub-agents too. Esc closes the search, then the menu, then the drawer, then lets go of an account, then closes Overview. The parser's tests run with `node --test mods/shepherd-overview/test/*.test.mjs`.

When a delivery arrives while Overview is open, the recipient shows it for a few seconds. A child with a confirmed launch message counts as a delivery from its parent. For later handoffs on the same core, the sender can record one with `shepherd handoff t7 "Review the migration"` after the task has reached the recipient. Install the helper on the sending machine.

## Status line

`shepherd report` copies an agent's status line data onto its herdr-core terminal, so Herdr App sees it for every connected machine. Call it from the status line script after reading stdin:

```sh
command -v shepherd >/dev/null && { printf '%s' "$input" | shepherd report >/dev/null 2>&1 & }
```

It needs `jq` and `hc`, does nothing outside herdr-core, and writes labels only when a value changes (or every 5 minutes for the quota). Claude Code (`rate_limits`) and Antigravity CLI (`quota` buckets) report quota this way; Copilot CLI's status line carries none. For Antigravity, `shepherd report` prefers its local language server's quota summary (`RetrieveUserQuotaSummary`, per model group, with 5h buckets on paid tiers): agy hands the server's address and CSRF token only to the commands it runs for its agent, so `shepherd report` looks for them in the environment of that agy's descendants (found through `hc get`), keeps them in `~/.cache/shepherd/agy-ls-<pid>` (mode 0600) until that agy exits, and sends them only to `localhost`. Until a command has run, the status line's numbers are used.

Antigravity names its thinking level in the model's name (`Gemini 4 Neon (Medium)`); `shepherd report` splits it into the model and `effort`.

Codex and OpenCode have no status line command, so each has its own way in, and both hand `shepherd report` the same JSON:

- **Codex** (0.177 and later): `shepherd statusline codex` is a Codex status line provider (a small MCP server) that draws Codex's footer, with the items `tui.status_line` used to show (each limit Codex reports, named by its length), and reports the thread's model, reasoning, context and cache. It is experimental in Codex; enable it in `~/.codex/config.toml`:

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

  Codex runs it on the machine where Codex runs, which needs `python3`. `/statusline` → *Choose a status line provider* switches back to Codex's own footer.
- **OpenCode** (2.x): the TUI plugin `opencode/plugins/shepherd-session` (installed into `~/.config/opencode/plugins` when that directory exists) reads the shown session's last step every 2 seconds: model, variant, tokens against the model's context limit, and cache reads. It runs in each TUI, because OpenCode's server half is shared by every terminal. OpenCode loads it when a TUI starts.

When no label is fresh, `shepherd-quota` asks the machine holding the login. On that machine, `curl` calls the provider's own usage endpoint, so the token never leaves it. These endpoints are undocumented and may change: `api.anthropic.com/api/oauth/usage` for Claude (reads `~/.claude/.credentials.json`, or the macOS Keychain) `chatgpt.com/backend-api/wham/usage` for Codex (reads `~/.codex/auth.json`), `api.github.com/copilot_internal/user` for Copilot (reads Copilot CLI's `~/.copilot/config.json`, else OpenCode's Copilot login, else `gh auth token`), and `opencode.ai/zen/go/v1/usage` for OpenCode Go (reads the OpenCode Console sign-in from `opencode.db`, with `sqlite3` or `python3`; an expired sign-in is refreshed by opening OpenCode). Antigravity reports through its local language server or status line. This needs `curl` and `jq` on that machine. Every account shows only the windows its numbers have, named by their length: Codex may report a 5h window and a week, or the week alone, and a Claude or OpenCode Go window that is missing is left out too. An account with none reads *No limits reported* in the Usage dialog. The parsers' tests run with `node --test mods/shepherd-quota/test/*.test.mjs`, those of the Codex status line and `shepherd report` with `node --test test/*.test.mjs`.

**Refresh usage** checks each provider once per machine where it is running or previously returned usage, even after you close its terminal. Background checks only query running providers. It joins requests already in progress. Antigravity updates through `shepherd report` only. Hover over the failure count for details. If a request fails, the account keeps its last reading and timestamp. After a limit resets, *Awaiting update* appears until the next reading.

**Most urgent** ranks accounts by remaining quota and how far usage has run ahead of elapsed time. The tick on each bar marks the fraction of time left. Click a warning to expand the account and see where its numbers came from.

## Copilot CLI status

Claude Code, Codex, Antigravity CLI and OpenCode (2.1 and later) tell herdr-core what they are doing with OSC 7501, so Herdr App knows them as agents. Copilot CLI does not yet ([github/copilot-cli#5320](https://github.com/github/copilot-cli/issues/5320)), so `shepherd hook copilot` does it from Copilot's hooks: `install.sh` puts `shepherd-status.json` in `~/.copilot/hooks` when that directory exists. Prompts and tools report working, permission prompts blocked, the end of a turn idle. A cancel fires no hook, so while Copilot is working or blocked, a watcher reads the screen (`hc read`) every 2 seconds and reports idle when a new "cancelled by user" line appears. Outside herdr-core it does nothing.

## Labels

Shepherd keeps its state on herdr-core terminal labels, so every Herdr client sees the same:

| Label | Written by | Value |
| --- | --- | --- |
| `shepherd.tab-name` | An agent, on request: `hc label "$HC_TERMINAL_ID" 'shepherd.tab-name=Short task name'` | Renames the terminal's tab (up to 80 characters), then is cleared. `herdr.tab-name` is still accepted. |
| `shepherd.space-name` | An agent or a script, on a terminal started with `hc`: `hc run --label 'shepherd.space-name=swag-server' ...` | Puts the terminal in the space with that name on its machine, making the space when there is none, by setting `herdr.space`; then is cleared. Herdr hides `hc` terminals without `herdr.space`. |
| `shepherd.pane-name` | An agent or you: `hc label "$HC_TERMINAL_ID" 'shepherd.pane-name=api'` | Shown after the tab's name. `shepherd.pane-name=` removes it. |
| `shepherd.badge` | Right-click menu, agent or script | Plain text or `{"text":"Review","color":"#6699cc","url":"https://example.com"}`. Clear to show automatic badges again. |
| `shepherd.issue` | Agent or script | `{"n":42,"url":"https://example.com/issues/42"}` |
| `shepherd.ci` | Agent or script | `{"state":"failed","url":"https://example.com/build/1"}`. With a PR, the badge links to the PR. |
| `shepherd.preview` | Agent or script | An HTTP or HTTPS URL to open in the browser. |
| `shepherd.session` | `shepherd report` (Codex: `shepherd statusline codex`; OpenCode: its `shepherd-session` plugin) | JSON: `model`, `model_id`, `effort`, `thinking`, `fast`, `ctx` (percent, as the agent counts it), `tokens` and `size` (tokens in context and the model's window), `cache` and `pr` (`n`, `url`, `state`, `kind`). |
| `shepherd.quota` | `shepherd report` | JSON: `provider`, `account` (`id`, `email`, `org`), `five_hour` and `seven_day` (`used` %, `resets` epoch seconds; a window Claude Code did not report is left out) and `at`. Antigravity's has `source`, `plan` and `windows` (`id`, `used` %, `resets` ISO time, and from the language server `group` and `window`) in place of the two windows. |
| `shepherd.snooze` | `workspace-agents` | JSON: `until` (epoch ms), `from` (the status when snoozed) and `at`. |

Shepherd also reads `herdr.pinned` (Herdr's pins), and keeps the fallback quota in the app's shared `shepherd.quota` value. `shepherd-quota` shares every account, with the terminals drawing on it, as `shepherd.quota.accounts` for Overview, and `workspace-agents` shares its log of state changes as `shepherd.events` and each space's git as `shepherd.spaces.git`, since mods cannot import each other's files.

