# Shepherd

Shepherd is a workspace layout and agent telemetry layer for Herdr App. It shows which coding agents need attention, tracks account quotas across machines, and keeps project files, chat views, and live previews beside your terminals.

## Install

Requirements: Node.js 22+ (24 recommended) and `hc` on agent machines. No `jq`, `curl`, `python3`, or `sqlite3` is required.

```sh
git clone https://github.com/progamesigner/shepherd.git
cd shepherd
sh install.sh
```

| Machine role | Command | Installed components |
| --- | --- | --- |
| Viewing computer (Herdr App) | `sh install.sh --app-only` | `layouts/Shepherd.json`, 5 self-contained `shepherd-*` mods, merged `keys.json` |
| Agent machine (`herdr-core`) | `sh install.sh --cli-only` | `~/.local/bin/shepherd` CLI and drop-in hooks/plugins for existing Copilot and OpenCode setups |
| Both roles | `sh install.sh` | Both parts |

Existing files replaced during installation are backed up with a `.bak` suffix. Third-party mods are left untouched. Put `~/.local/bin` on your `PATH` and verify with `shepherd --help`.

## Quick start

1. Select the **Shepherd** layout in Herdr App and open a space.
2. Use the sidebar to switch spaces or panes, or switch sort order to **Priority** to surface blocked and finished agents first.
3. Toggle **Project** or **Preview** from the top toolbar, and click the agent icon beside the active tab name (or press `Ctrl + `` `) to switch between terminal and chat.
4. Connect your coding agents (Claude Code, Antigravity, Copilot CLI, Codex, OpenCode) using [docs/integrations.md](docs/integrations.md) to populate model, context, and quota details.

## Overview and Maestro

| Command palette | CLI | Action |
| --- | --- | --- |
| **Open Overview** | `shepherd open overview` | Opens Raven's Rest when installed |
| **Toggle Maestro sidebar** | `shepherd open swarm` | Toggles the Maestro right sidebar when installed |

## Documentation

| Topic | Guide |
| --- | --- |
| Architecture, layering, and repository layout | [docs/architecture.md](docs/architecture.md) |
| Agent harnesses, status lines, hooks, and CLI reference | [docs/integrations.md](docs/integrations.md) |
| Terminal labels, wire schemas, and app feeds | [docs/data.md](docs/data.md) |
| Extending Shepherd with panels, screens, or standalone mods | [docs/extending.md](docs/extending.md) |
| Daily workspace workflows and live preview configuration | [docs/workspace.md](docs/workspace.md) |
| Tests and performance benchmarks | [docs/benchmarks.md](docs/benchmarks.md) |

## Releases

Set the product version in `VERSION` (without the `v` prefix), then merge the change to `main`.
Checks test and package pull requests and pushes to `main`. After the same commit
has passed the `main` push checks, push its matching `v<version>` tag to create a
GitHub Release automatically. Deleted tags and commits without successful `main`
checks cannot release. Prerelease versions create prereleases.

Release reruns compare published assets with the rebuilt package and fail if they
differ. Draft assets can be replaced before publication. Packages are attached to
GitHub Releases; this workflow does not publish to external package registries.
