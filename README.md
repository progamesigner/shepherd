# Shepherd

Shepherd is a workspace for coding agents in Herdr App. See which agents need a reply, check how much quota remains and open the right terminal across connected machines.

## Install

If you use Herdr App and run agents on the same computer, install both the layout and the command-line tools there.

```sh
git clone https://github.com/progamesigner/shepherd.git
cd shepherd
sh install.sh
```

If you work across machines, choose what each machine needs. Run the installer from the repository root.

| Where | Command | What you get |
| --- | --- | --- |
| Computer running Herdr App | `sh install.sh --app-only` | Layout, mods and shortcuts |
| Machine running agents in herdr-core | `sh install.sh --cli-only` | CLI, reporting helpers and integrations for existing Copilot and OpenCode installations |
| Computer that also needs `shepherd open` | `sh install.sh` | Both parts |

The installer backs up files it replaces with a `.bak` suffix. It leaves other mods in place. With `jq` installed, it merges [shortcuts](keys.json) into Herdr's settings. Without it, the toolbar still works.

For the CLI, put `~/.local/bin` on your `PATH` and run `shepherd --help`. Reporting also needs Bash, `hc` and `jq` on the agent machine.

## Try it

1. Select the **Shepherd** layout in Herdr App. Open a space with a terminal.
2. Click a row in the sidebar to focus its pane. Choose **Priority** to bring agents waiting for you to the top.
3. Open **Project** to inspect files and Git changes. Click the agent icon beside the tab name to switch between chat and terminal.
4. If you installed [Raven's Rest](https://github.com/progamesigner/ravens-rest), click the raven at the left of the tab bar to see all machines.

The workspace works before you configure reporting. To see model and context details, [connect your agent](docs/integrations.md). Click the quota in the sidebar to see the accounts Shepherd knows about.

## Overview and Maestro

| Action in the command palette | CLI on the viewing computer | What happens |
| --- | --- | --- |
| **Open Overview** | `shepherd open overview` | Raven's Rest if installed, otherwise nothing happens |
| **Toggle Maestro sidebar** | `shepherd open swarm` | Shows or hides Maestro on the right, or prompts you to install it |

Click **Maestro** to the left of **Project** to show the sidebar. Click it again to hide it. Choose **⤢** in the sidebar to open the full view in a tab.

Raven's Rest and Maestro are separate mods. Both leave Project or Preview in place. The CLI sends the action to a running Herdr App with Shepherd Tabs loaded.

## Find a guide

| I want to… | Read |
| --- | --- |
| Organize tabs, preview a file or capture a simulator | [Workspace guide](docs/workspace.md) |
| Set up status lines, hooks or quota refresh | [Agent setup and CLI](docs/integrations.md) |
| Trace a command or find the code behind a view | [Architecture](docs/architecture.md) and [mod IDs](docs/architecture.md#match-a-view-to-its-mod) |
| Build a panel, a screen or an independent mod | [Extending Shepherd](docs/extending.md) |
| Check a label, field or unit | [Data reference](docs/data.md) |
| Run tests or compare performance | [Tests and benchmarks](docs/benchmarks.md) |

## Labels

Agents and scripts can name a pane or set a badge with `hc label`. For example, run this inside the terminal you want to name.

```sh
hc label "$HC_TERMINAL_ID" 'shepherd.pane-name=api'
```

Set the value to an empty string to clear it. See the [label reference](docs/data.md#terminal-labels) for the other names.
