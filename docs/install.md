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
- `mods/shepherd-workspace/`, `mods/shepherd-chat/`, `mods/shepherd-project/`, `mods/shepherd-preview/` and `mods/shepherd-live/`. Each mod includes the shared code and icons it needs. For example, Workspace ships its own branch icon in `mods/shepherd-workspace/icons/branch.svg`. You can delete one mod without breaking the others.
- `keys.json`. The installer adds the `layout:Shepherd` binding and keeps your other entries. If they already include it, the file is not touched. If the file is not valid JSON it is replaced, and the old text is kept as a [backup](#backups).

The CLI part writes:

- `~/.local/bin/shepherd` and its code in `~/.local/bin/.shepherd/`
- `hooks/shepherd-status.json` in `~/.copilot` (or `$COPILOT_HOME`), only when that directory exists
- `plugins/shepherd-session/tui.js` in `~/.config/opencode`, only when that directory exists

Both parts write `~/.local/state/shepherd/installed.json`, a list of the files Shepherd wrote with a hash of each. The next install uses it to tell your files from its own.

Put `~/.local/bin` on your `PATH` and run `shepherd --help` to check. Then select the **Shepherd** layout in Herdr App. If the app was open and still shows the old files, restart it.

## Backups

Before the installer replaces a file that Shepherd did not write, or one you edited since the last install, it copies that file beside itself with `.bak` added to the name. If `.bak` is taken it uses `.bak.1`, then `.bak.2`. It never overwrites or deletes a backup, so your original stays in `.bak` and each later edit gets the next number. The installer prints the name of every backup it makes.

A file that already has the right content is left alone. A file that is still exactly as Shepherd wrote it is replaced without a backup, so an update does not keep the previous Shepherd version. To go back, install the older release, but copy your `.bak` files somewhere else first if that release is 2.0.1 or older.

The installers in 2.0.1 and older kept no list and overwrote `.bak` on every run. If you installed with one of them:

- An existing `.bak` is kept, but after two or more installs it may hold an older Shepherd file instead of yours. An original that was already overwritten cannot be recovered.
- The first install with a newer version cannot tell which files are yours, so it backs up every file it changes. Later installs back up only yours.

## Update

Get the new version (`git pull`, or download and unpack the new release), then run the same install command again.

Unsent text in a chat box lives only in the running app, so send or copy it before you restart Herdr App. Terminals belong to `herdr-core` and keep running. Draft review comments in **Changes** are saved by the app and stay.

The installer does not delete files that a newer version no longer ships. After coming from 1.x, remove what 2.0 stopped using:

```sh
cd ~/.config/herdr-app/mods && rm -rf shepherd-brand shepherd-menu shepherd-pane shepherd-quota shepherd-tabs workspace-agents
cd ~/.local/bin && rm -rf .shepherd-libexec shepherd-report shepherd-handoff shepherd-codex-statusline shepherd-copilot-status
```

Before you delete the old commands, change any status line or hook setting that still calls them. Use the [agent hooks](integrations.md#activity-hooks-protocol-v2) in place of `shepherd-report` or `shepherd report`.

## Remove

There is no uninstall command. To take Shepherd out by hand:

1. In Herdr App, switch to another layout, so the app is not showing files you are about to delete.
2. In each agent's settings, remove the status lines, hooks and MCP servers that call `shepherd`. An agent that still calls a missing command will report an error.
3. Delete the files:

```sh
rm -f ~/.config/herdr-app/layouts/Shepherd.json
cd ~/.config/herdr-app/mods && rm -rf shepherd-workspace shepherd-chat shepherd-project shepherd-preview shepherd-live
rm -rf ~/.config/herdr-app/data/shepherd-chat
rm -rf ~/.local/bin/shepherd ~/.local/bin/.shepherd ~/.local/state/shepherd
rm -f ~/.local/bin/shepherd.bak*
rm -f "${COPILOT_HOME:-$HOME/.copilot}/hooks/shepherd-status.json"*
rm -rf ~/.config/opencode/plugins/shepherd-session
rm -rf "${XDG_CACHE_HOME:-$HOME/.cache}/shepherd"
```

4. Delete the `layout:Shepherd` entry from `~/.config/herdr-app/keys.json`, and `~/.config/herdr-app/preview-hosts.json` if you made one.

These commands also delete the backups of the files they remove, except the ones beside `Shepherd.json`. Those and the ones beside `keys.json` remain, in case you want your earlier files back. `shepherd.*` labels stay on running terminals until those terminals end. Nothing else reads them.
