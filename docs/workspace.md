# Using the workspace

[Home](../README.md) · [Install](install.md) · [Agent setup](integrations.md)

## Find a terminal

Choose **Grouped by space** to see machines, spaces and their tabs. Hover over the space icon to see its machine and configured folder. Click **+** to add a tab or fold the space to see a count of hidden rows.

Choose **Priority** to sort agents by urgency. Plain terminals appear below them. In either view, click a row to focus its pane. Use the chevron in the toolbar to switch tabs in the current space or drag them into a new order.

A red ⚠ means the agent needs your input. Hover over the row to see the snooze clock in the same spot. Click the arrow beside it to expand or collapse the sub-agent list. The button shows the count when collapsed and shrinks to just the arrow when expanded.

| To… | Do this |
| --- | --- |
| Keep a terminal near the top | Hover over its icon and pin it. It stays in its space too. |
| Reorder pinned items | Drag a row within **Pinned**. Shepherd remembers the order in both views and keeps each space’s tab order unchanged. |
| Come back to an agent later | Snooze it for an hour, until tonight or until tomorrow morning. It wakes early if it needs you or finishes. |
| Copy details for another agent | Right-click and choose **Copy for agent**. Each line gives the task name, address and folder. Copying folders alone removes duplicates. |
| Close a pane or tab | Right-click its row and choose the close action. |

The sidebar shows the open GitHub PR (`#42`) or GitLab MR (`!42`). The number is gray for drafts, green for approvals, red for requested changes and blue otherwise. A separate mark shows CI status. Hover for the review decision and CI status. Click to open the request or run.

| CI status | With a request | Without a request |
| --- | --- | --- |
| Passed | `#42 ✓` | Hidden |
| Pending | `#42 ◌` | `◌` |
| Failed | `#42 ✕` | `✕` |
| No reading | `#42` | Hidden |

Version 2.3 removes the custom badge editor and ignores `shepherd.badge`. Scripts can still [set CI status, an issue or a preview link](data.md#terminal-labels).

## Read the header

The toolbar follows the focused pane or the terminal shown in Chat. Each pane can have a different checkout, even when branches share a name. The Git control shows the branch, commits ahead and behind, changed file count, [request and CI](integrations.md#pull-requests-and-ci), including successful branch runs. A warning marks a local or reported merge conflict. Issue and preview links appear beside it.

Hover over Git to see staged, unstaged, untracked and conflicted files. A file can have both staged and unstaged edits. When available, the card shows the request title, review decision, merge status, GitHub check totals and reading ages. GitHub checks marked skipped or neutral count as passing. GitLab reports the pipeline status.

A spinner shows that the agent is working. The toolbar and pane header keep tool summaries and alerts beside it.

A single pane uses the toolbar by default. Enable **Single pane header** for separate pane controls. Split panes show their folders, branches and any custom names. Right-click a sidebar row to rename a pane or copy its address. In the terminal’s right-click menu, **Close pane** appears below the copy actions.

The toolbar or pane header shows the provider icon, each quota-window name, its bar and the percentage left, for up to two windows. The bar and number use the theme accent above 50%, yellow at 20–50% and red below 20%. Stale readings turn gray after 30 minutes. Click the sidebar quota to see [all accounts](integrations.md#quota-probes-shepherd-usage).

Hover over the quota or info icon for reset times, model, effort, speed, cache hits and **context used**. Click the terminal ID on the card to copy the full address, including the remote machine name.

The tick on each quota bar in the card and account list marks the fraction of time left until reset. Hover over a window in the account list to compare usage with elapsed time. The list warns when consumption exceeds the elapsed share by more than 10 percentage points. The card estimates time to exhaustion only when recent readings span at least ten minutes, usage has increased by at least two percentage points and the estimate falls before reset.

The card shows free tokens when the agent reports both the token count and the window size. A separate **Compact** row appears only with an explicit token threshold. At 80% the header also warns about context. Codex excludes a 12,000-token baseline from its percentage, so it can differ from the raw token ratio. The age beside each reading comes from its source. A dash means the time is unknown.

## Switch between terminal and chat

Click the agent icon beside the tab name or press <kbd>Ctrl</kbd> + <kbd>`</kbd> with the [default shortcut](../keys.json). The choice stays with this tab on this computer. Other clients still see the same terminal panes. The toolbar shows the Chat pane’s branch and working folder when space allows. Check the terminal address beside the message box before sending.

Press **Enter** to send or **Shift+Enter** for a new line. **Stop** stays available while you write the next message. If you scroll up, **New activity** takes you back to the latest update. When an agent needs an answer, choose an option in Chat or switch to the terminal if no choices appear.

Chat shows the reported model, effort and permission mode when available. Change them in the agent's own interface, not in Chat.

Paste a screenshot with **Ctrl+V** (**Cmd+V** on macOS), drop files into Chat or choose **+** to open the system file picker. Use **Paste** to request an image or files explicitly if the clipboard also contains text. On Linux, clipboard attachments use `wl-paste` from `wl-clipboard` on Wayland or `xclip` on X11.

Click an image preview to open it, or **×** to remove an attachment. You can send an image without typing a message. Chat keeps a local copy under `data/shepherd-chat/` in the app folder and copies remote attachments to the agent's machine before sending. Codex App Server and ACP agents that advertise image input receive PNG, JPEG, GIF and WebP images directly. Regular terminal sessions and text-only agents receive file paths. Chat shows which method it will use before you send.

If a send fails, check whether the message arrived before you try again. **Restore draft** brings back the text and attachments. If you already started typing, **Append to draft** adds them after your new text.

Chat keeps the latest 600 messages of a conversation. It remembers the unsent text and attachments of the sixteen terminals you opened most recently, and only while Herdr App is running. Send or copy a draft you care about before you cycle through more conversations or restart the app.

### Start a server session

In a fresh Herdr terminal, go to the project folder and run one command. The agent needs to be installed and signed in on that machine. See [agent setup](integrations.md#chat-servers) for requirements.

| Agent | Command | Protocol |
| --- | --- | --- |
| Codex | `shepherd chat codex` | Codex App Server |
| OpenCode | `shepherd chat opencode` | ACP |
| GitHub Copilot | `shepherd chat copilot` | ACP |
| Antigravity | `shepherd chat antigravity` | ACP |

Wait for **Open Chat**, then press <kbd>Ctrl</kbd> + <kbd>`</kbd>. Check the agent and protocol beside the message box. You can read replies as they arrive, expand tool calls and stop the current turn. While the agent works, you can draft your next message. Send it when the turn ends. Chat does not queue it automatically.

Review each permission request before choosing an option. Chat shows one-time choices and never grants permanent access. If you stop an ACP turn, Chat cancels any pending permission requests. Send becomes available again when the agent confirms the turn has ended.

Chat sends slash commands as plain text. For commands or prompts that require the agent's own interface, launch its regular CLI in a separate terminal.

Return to the launching terminal and press **Ctrl+C** to end the server session. Each launch starts a fresh conversation. Chat cannot attach to a running server or resume a past server session.

Regular terminal sessions still use transcript files. For Codex, Chat ignores Guardian reviews and subagent transcripts when it looks for the main conversation. If it finds no main conversation or more than one, use the terminal to read the conversation.

## Inspect a project

**Project** follows the focused pane's folder. If the folder disappears, it falls back to the space's folder. The header shows the repository, branch and whether you're in a linked worktree.

| Tab | What you can do |
| --- | --- |
| **Files** | Browse the folder tree, see added and removed lines, or press **/** to search. Switch from **git** to **disk** to include files Git doesn't list. |
| **Changes** | Review uncommitted changes, the last commit or the branch. Send line comments to an agent or make a commit. |
| **History** | Explore the repository's commit graph. |

In **Files**, use arrow keys to move and **Esc** to leave search. Press **Space** or double-click to preview the selection. Press **Enter** or Ctrl-double-click to open it in a tab. Drag a file into a terminal or use the context menu to send an `@path` reference.

Changes builds on [herdr-reviewer](https://github.com/vytasgavelis/herdr-reviewer) at `424ca3e`. History builds on [herdr-git-graph](https://github.com/rabeeh-ta/herdr-git-graph) at `b70e795` with update checks disabled. Both use the MIT license.

## Preview a file

The read-only file viewer follows your selection in **Files**. Press **Esc** to close the floating viewer. Use **⋯** to open a tab, copy the path, reveal a local file or download a remote file. Opening a remote file in the default app copies it here first.

Markdown and JSON let you switch to raw text. CSV and TSV open as tables. Images fit the window. On macOS, the viewer also converts HEIC, AVIF, TIFF, PSD and JPEG 2000 with `sips` and displays the first 50 PDF pages with PDFKit. Unsupported binaries still offer file actions.

The viewer watches local files and checks remote files every three seconds. It caches remote images and PDFs locally and transfers them again when their checksums change.

## Preview a website or simulator

The toolbar's monitor button opens **Preview**, a panel of screenshots. Each space remembers whether it's open. Pin a preview to keep it visible as you switch terminals.

**Web** uses a fresh browser profile for each capture. Enter an HTTP or HTTPS URL, select **Local** or a connected machine, then press **Enter** or **Refresh**. A remote localhost URL goes through a temporary SSH tunnel to that port. Links to other local ports can fail.

**Android** and **iOS** run locally or on a configured remote host over SSH. Choose **Start** to boot the configured Android AVD (or first available AVD) or an iPhone simulator. Choose **Refresh** for an already running device. **Live** captures every three seconds and skips a tick if the previous capture is still running. Closing Preview leaves the device running. While the panel is open, `herdr-app do shepherd-live.ios` and `herdr-app do shepherd-live.android` capture the selected host's running device.

### Capture requirements

- Put Node.js on Herdr's `PATH`. For web pages, install Chrome or Edge, or point `SHEPHERD_BROWSER` to another Chromium executable.
- For simulators, configure SSH hosts, simulator targets, and an optional `androidAvd` in `~/.config/herdr-app/preview-hosts.json` (or set `SHEPHERD_ANDROID_AVD`). If `simulators` is omitted, connected Herdr machines and `local` are offered. For remote captures, set up OpenSSH with non-interactive authentication.
- Install Xcode for iOS or the Android SDK for Android on the simulator host.

```json
{
  "hosts": {
    "mac": "dev@my-mac",
    "pod": "ubuntu@dev-pod"
  },
  "simulators": ["mac"],
  "androidAvd": "Pixel_36"
}
```

Preview keeps the latest six frames under `mods/shepherd-live/.cache` on the viewer. A [preview label](data.md#terminal-labels) can suggest a URL or device. Public URLs wait for your confirmation. Switching panes never starts a device.
