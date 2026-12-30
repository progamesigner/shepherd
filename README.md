# Shepherd

Shepherd is a layout and a set of mods for Herdr App, for people who run several coding agents at once. Its sidebar shows which agents are blocked or finished and how much account quota is left on each machine. Beside the terminals it puts a chat view of the agent's conversation, the project's files and changes, and live previews.

Agents report their model, context and activity through terminal labels in `herdr-core`, so an agent on a remote machine shows up the same way as a local one.

## Get started

You need Herdr App on the computer you look at, Node.js 22 or newer (24 recommended) and a POSIX `sh`. Machines where agents run also need `hc`. Nothing else is required.

The installer only copies files and does not touch running terminals. It replaces a layout of your own named `Shepherd` and your `` ctrl-` `` binding inside that layout, after copying your file to `<name>.bak`. Later installs never overwrite that backup. The [install guide](docs/install.md) lists every file it writes and how to try it in an empty directory first.

Download the latest release and install both parts:

```sh
curl -fsSLO https://github.com/progamesigner/shepherd/releases/latest/download/shepherd.tar.gz
tar -xzf shepherd.tar.gz
cd shepherd
sh install.sh
```

The last line of output is `Installed Shepherd`. Put `~/.local/bin` on your `PATH` and run `shepherd --help`, which prints the command list.

| Machine | Command | What it installs |
| --- | --- | --- |
| Viewing computer (Herdr App) | `sh install.sh --app-only` | The `Shepherd` layout, five `shepherd-*` mods and one key binding |
| Agent machine (`herdr-core`) | `sh install.sh --cli-only` | The `shepherd` command, plus a hook for Copilot CLI and a plugin for OpenCode where those are set up |
| Both in one | `sh install.sh` | Both parts |

Then, in Herdr App:

1. Select the **Shepherd** layout and open a space. The sidebar lists your machines, spaces and terminals.
2. [Connect your coding agents](docs/integrations.md) (Claude Code, Antigravity, Copilot CLI, Codex, OpenCode). Configure hooks for session details and activity. Footers are optional. Shepherd checks quota separately on each agent machine.

## Everyday use

- Switch the sidebar's sort to **Priority** to bring blocked and finished agents to the top.
- Click the agent icon beside the tab name, or press <kbd>Ctrl</kbd> + <kbd>`</kbd>, to switch a tab between its terminal and chat.
- Toggle **Project** or **Preview** from the top toolbar to see files, changes and history, or a screenshot of a website or simulator.

Two other mods open from Shepherd when they are installed:

| Command palette | CLI | Action |
| --- | --- | --- |
| **Open Overview** | `shepherd open overview` | Opens Raven's Rest |
| **Toggle Maestro sidebar** | `shepherd open swarm` | Shows or hides the Maestro sidebar on the right |

## Documentation

| I want to… | Start here |
| --- | --- |
| Install on one machine or several, update, or remove Shepherd | [Install, update or remove](docs/install.md) |
| Connect an agent, or look up a `shepherd` command | [Agent setup and CLI](docs/integrations.md) |
| Find a terminal, chat with an agent, review a project or set up previews | [Using the workspace](docs/workspace.md) |
| Set a tab name, badge or link from a script, or read Shepherd's data in my own mod | [Data reference](docs/data.md) |
| Add a panel or a screen, or reuse Shepherd's code in another mod | [Extending Shepherd](docs/extending.md) |
| Understand how the parts fit before changing the code | [Architecture](docs/architecture.md) |
| Run the tests and benchmarks, or package a release | [Tests, benchmarks and releases](docs/benchmarks.md) |
| Change the code with a coding agent | [AGENTS.md](AGENTS.md) |

## Development

Clone the repository, since the release package leaves out the tests. There is nothing to build and there are no dependencies to install.

```sh
git clone https://github.com/progamesigner/shepherd.git
cd shepherd
node --test tests/**/*.test.mjs tests/*.test.mjs
```

The tests install into temporary directories. To look at an installed tree yourself, run `SHEPHERD_TARGET=$(mktemp -d) sh install.sh`. Running `sh install.sh` without it replaces the files of the Herdr App you are using.

## License

Shepherd's own code is under the [MIT License](LICENSE). Third-party code keeps its license:

- **Changes** builds on [herdr-reviewer](https://github.com/vytasgavelis/herdr-reviewer) ([MIT](mods/shepherd-project/changes/LICENSE)), which itself includes code from Herdr's "changes" mod (Apache-2.0, see the [notices](mods/shepherd-project/changes/THIRD-PARTY-NOTICES)).
- **History** builds on [herdr-git-graph](https://github.com/rabeeh-ta/herdr-git-graph) ([MIT](mods/shepherd-project/history/LICENSE)).
- Most icons are drawn after [Lucide](https://lucide.dev) ([ISC](mods/shepherd-workspace/icons/LICENSE-lucide.txt)).
