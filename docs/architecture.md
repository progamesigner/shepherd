# Shepherd Architecture

[Home](../README.md) · [Install](install.md) · [Agent setup](integrations.md) · [Data reference](data.md) · [Extending](extending.md)

Shepherd is organized around two platform boundaries:

1. **Two-machine split**: Agents may run on remote machines while Herdr App runs locally. `herdr-core` terminal labels are the cross-machine state bus.
2. **Mod isolation**: Herdr loads each mod under `~/.config/herdr-app/mods/<id>/` independently. Mods cannot import across mod directories.

## Four-layer design

| Layer | Directory | Responsibility |
| --- | --- | --- |
| Core | [`core/`](../core) | Single source of truth for wire schemas (`protocol.js`), agent provider detection & quota parsing (`providers.js`), Git status (`git.js`), naming (`naming.js`), path/OS helpers (`platform.js`), inventory (`inventory.js`), event journal (`journal.js`), screen registry (`screens.js`), and shared GPUI cards (`ui.js`, `card.js`, `copy.js`). |
| Agent CLI | [`cli/`](../cli) & [`integrations/`](../integrations) | Unified Node.js ESM CLI (`shepherd`) handling status lines, `report`, the Codex MCP stdio server, harness hooks (`hook`, with OSC 7501 status for Copilot), activity events (`event`), actions sent back to a terminal (`act`), and on-demand `usage` probes. Drop-in third-party configs live under `integrations/`. |
| Workspace & tool mods | [`mods/`](../mods) & [`layouts/Shepherd.json`](../layouts/Shepherd.json) | Five `shepherd-*` mods: one consolidated chrome mod (`shepherd-workspace`) plus four independent tool mods (`shepherd-chat`, `shepherd-project`, `shepherd-preview`, `shepherd-live`). |
| Assembly & verification | [`scripts/install.mjs`](../scripts/install.mjs), [`tests/`](../tests), [`perf/`](../perf) | Self-contained mod installer (copies referenced `core/` files into each installed mod and rewrites imports, eliminating symlinks), unified `node --test` suite, and performance benchmarks. |

## Mod boundaries

All tightly coupled workspace chrome lives in `mods/shepherd-workspace`, dispatched by `props.view` in [`layouts/Shepherd.json`](../layouts/Shepherd.json):

| View (`props.view`) | Module | Role |
| --- | --- | --- |
| `brand` | [`views/brand.js`](../mods/shepherd-workspace/views/brand.js) | Sidebar top bar: palette, picker, sort toggle, sidebar collapse |
| `agents` | [`views/agents.js`](../mods/shepherd-workspace/views/agents.js) | Machines, spaces, agent rows, sub-agent trees, snooze, drag reorder |
| `quota` | [`views/quota.js`](../mods/shepherd-workspace/views/quota.js) | Sidebar footer quota bar, machine switcher, and Usage dialog |
| `tabs` | [`views/tabs.js`](../mods/shepherd-workspace/views/tabs.js) | Top toolbar, tab picker, chat toggle, right-panel toggles, screen actions |
| `pane` | [`views/pane.js`](../mods/shepherd-workspace/views/pane.js) | Terminal pane header and context hover card |
| `menu` | [`views/menu.js`](../mods/shepherd-workspace/views/menu.js) | Context menus and inline badge editor |

Background state and reconciliation inside `shepherd-workspace` are separated from rendering under [`mods/shepherd-workspace/state/`](../mods/shepherd-workspace/state):

- `labels.js`: reconciles `shepherd.tab-name` and `shepherd.space-name` requests and cleans up idle default tabs.
- `spaces.js`: schedules per-space Git status checks, worktree nesting, machine reconnects, and space colors.
- `usage.js`: merges `shepherd.quota` labels with on-demand `shepherd usage <provider>` probes and publishes `shepherd.quota.accounts`.
- `sidebar.js`, `panels.js`, `badges.js`, `tree.js`: pure state helpers for sidebar geometry, panel persistence, badges, and helper trees.

Independent tool mods remain separate so they can be used, upgraded, or omitted independently:

| Mod | Role |
| --- | --- |
| [`mods/shepherd-chat`](../mods/shepherd-chat/main.js) | Transcript-backed chat view replacing the terminal pane |
| [`mods/shepherd-project`](../mods/shepherd-project/main.js) | Right panel combining Files, Changes, and Git History |
| [`mods/shepherd-preview`](../mods/shepherd-preview/main.js) | Read-only file preview (Markdown, JSON, CSV/TSV, images, PDF, code) |
| [`mods/shepherd-live`](../mods/shepherd-live/main.js) | Website and iOS/Android simulator screenshot preview |

## Data flow

1. On an agent machine, a harness invokes `shepherd statusline ...`, `shepherd report`, or `shepherd hook <harness> ...`.
2. [`cli/report.mjs`](../cli/report.mjs) normalizes model, effort, context, cache, PR, and quota payloads and writes `shepherd.session` / `shepherd.quota` labels through `hc label` (deduplicated for 5 minutes). For Claude, the quota `at` is the time of the session's last API response, so an idle session's redraws never replace a newer reading.
3. [`cli/hooks.mjs`](../cli/hooks.mjs) turns each harness hook into canonical events. [`cli/emit.mjs`](../cli/emit.mjs) appends them to a per-terminal log and writes the resulting state to the `shepherd.activity` label.
4. On the viewing computer, [`mods/shepherd-workspace/state/usage.js`](../mods/shepherd-workspace/state/usage.js) merges labels with on-demand `shepherd usage <provider>` queries and publishes `shepherd.quota.accounts`.
5. Views and external mods read labels and app feeds through [`core/protocol.js`](../core/protocol.js).

## Installation without symlinks

The repository contains zero symlinks. All mods import directly from `../../core/` (or `../../../core/`) during development and testing. When `sh install.sh --app-only` runs, [`scripts/install.mjs`](../scripts/install.mjs) copies each mod into `~/.config/herdr-app/mods/<id>/`, copies its transitively referenced `core/` files into `<mod>/core/`, and rewrites those import specifiers to local paths. The [install guide](install.md) lists everything the installer writes.
