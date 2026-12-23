# Install, update or remove Shepherd

[Home](../README.md) · [Agent setup](integrations.md) · [Using the workspace](workspace.md)

Shepherd has two parts. The app part is a layout and five mods for Herdr App on the computer you look at. The CLI part is the `shepherd` command for every machine where coding agents run under `herdr-core`. One machine can have both.

The installer only copies files. It never talks to Herdr App or `herdr-core`, so running terminals are not touched.

## Before you install

- You need Node.js 22 or newer (24 is what the checks run on) and a POSIX `sh`. Agent machines also need `hc`.
- A layout of your own named `Shepherd` is replaced, and so is your binding for `` ctrl-` `` inside that layout. Other layouts, other key bindings and mods whose names are not listed below stay as they are.
- To see what would be written without touching your home directory, install into an empty directory first:

```sh
SHEPHERD_TARGET=$(mktemp -d) sh install.sh
```

The first output line names the directory. Everything the installer would put in your home directory is under it.

## Install

Run one of these from the Shepherd directory.

| Machine | Command |
| --- | --- |
| Viewing computer and agent machine in one | `sh install.sh` |
| Viewing computer only | `sh install.sh --app-only` |
| Agent machine only | `sh install.sh --cli-only` |

The app part writes under `~/.config/herdr-app/`:

- `layouts/Shepherd.json`
- `mods/shepherd-workspace/`, `mods/shepherd-chat/`, `mods/shepherd-project/`, `mods/shepherd-preview/` and `mods/shepherd-live/`. Each mod gets its own copy of the shared code it needs, so you can delete one without breaking the others.
- `keys.json`. The installer adds the `layout:Shepherd` binding and keeps your other entries. If the file is not valid JSON it is replaced, and the old text is in `keys.json.bak`.

The CLI part writes:

- `~/.local/bin/shepherd` and its code in `~/.local/bin/.shepherd/`
- `hooks/shepherd-status.json` in `~/.copilot` (or `$COPILOT_HOME`), only when that directory exists
- `plugins/shepherd-session/tui.js` in `~/.config/opencode`, only when that directory exists

Put `~/.local/bin` on your `PATH` and run `shepherd --help` to check. Then select the **Shepherd** layout in Herdr App. If the app was open and still shows the old files, restart it.

## Backups

When the installer replaces a file, it first copies the old one beside it with `.bak` added to the name. There is one backup per file, and the next install overwrites it. After a first install the backup is your own file. After an update it is the previous Shepherd file, and your original is gone. If you care about a file the installer replaces, copy it somewhere else before you update.

## Update

Get the new version (`git pull`, or download and unpack the new release), then run the same install command again.

Unsent text in a chat box lives only in the running app, so send or copy it before you restart Herdr App. Terminals belong to `herdr-core` and keep running. Draft review comments in **Changes** are saved by the app and stay.

The installer does not delete files that a newer version no longer ships. After coming from 1.x, remove what 2.0 stopped using:

```sh
cd ~/.config/herdr-app/mods && rm -rf shepherd-brand shepherd-menu shepherd-pane shepherd-quota shepherd-tabs workspace-agents
cd ~/.local/bin && rm -rf .shepherd-libexec shepherd-report shepherd-handoff shepherd-codex-statusline shepherd-copilot-status
```

Before you delete the old commands, change any status line or hook setting that still calls them. `shepherd-report` is now `shepherd report`, and the [agent setup page](integrations.md) has the current command for each agent.

## Remove

There is no uninstall command. To take Shepherd out by hand:

1. In Herdr App, switch to another layout, so the app is not showing files you are about to delete.
2. In each agent's settings, remove the status lines, hooks and MCP servers that call `shepherd`. An agent that still calls a missing command will report an error.
3. Delete the files:

```sh
rm -f ~/.config/herdr-app/layouts/Shepherd.json
cd ~/.config/herdr-app/mods && rm -rf shepherd-workspace shepherd-chat shepherd-project shepherd-preview shepherd-live
rm -rf ~/.config/herdr-app/data/shepherd-chat
rm -rf ~/.local/bin/shepherd ~/.local/bin/shepherd.bak ~/.local/bin/.shepherd
rm -f "${COPILOT_HOME:-$HOME/.copilot}/hooks/shepherd-status.json"*
rm -rf ~/.config/opencode/plugins/shepherd-session
rm -rf "${XDG_CACHE_HOME:-$HOME/.cache}/shepherd"
```

4. Delete the `layout:Shepherd` entry from `~/.config/herdr-app/keys.json`, and `~/.config/herdr-app/preview-hosts.json` if you made one.

The `.bak` files go away with the directories above. The ones beside `Shepherd.json` and `keys.json` remain, in case you want your earlier files back. `shepherd.*` labels stay on running terminals until those terminals end. Nothing else reads them.
