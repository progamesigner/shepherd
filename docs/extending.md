# Extending Shepherd

[Home](../README.md) · [Architecture](architecture.md) · [Data reference](data.md)

Start with the smallest integration that gives your mod what it needs.

| Goal | Start here |
| --- | --- |
| Show agent data in your own mod | [Read terminal data](#read-terminal-data) |
| Open a separate screen like Raven's Rest | [Register a screen](#register-a-screen) |
| Keep a tool beside the terminal | [Add a docked panel](#add-a-docked-panel) |
| Build an inventory or collect your own updates | [Reuse a producer](#reuse-a-producer) |

## Read terminal data

Copy [data.js](../shared/data.js) and [agent.js](../examples/agent.js) into your mod. Keep them in the same directory. Both work without a Shepherd layout or an active Shepherd view.

Try this example in the repository root with Node 24.

```sh
node --input-type=module <<'JS'
import { agentCard } from "./examples/agent.js";

const terminal = {
  address: "mac/t7",
  status: "working",
  labels: { "shepherd.session": JSON.stringify({ model: "Example", ctx: 40 }) }
};
const card = agentCard(terminal);
console.log(card.id, card.state, card.model, card.context);
JS
```

Expected output is `mac/t7 working Example 40`. Remove the label and the card still has the address and state. If the terminal has a program name, the card uses it when the model is missing.

Inside Herdr, pass the space and `shared` function to include quota windows and Git details when available.

```js
import { shared, terminals } from "herdr";
import { agentCard } from "./agent.js";

export function cards(space, members) {
  return terminals().filter(t => members.has(t.address)).map(t => agentCard(t, space, shared));
}
```

Here `members` is a set of full terminal addresses. To use a different backend, pass a fourth argument with `session`, `accounts`, `accountFor` and `spaceGit` functions. The [data tests](../test/data.test.mjs) show a replacement source.

## Register a screen

A screen opens over the current workspace. The external mod owns the dialog's content, actions and dependencies. For example, the screen ID `overview` opens the mod `ravens-rest`.

1. Install your mod on the viewing computer. Its directory under `~/.config/herdr-app/mods/` needs `mod.json` and `main.js`.
2. Add an entry to [shared/screens.js](../shared/screens.js). Use a stable `id` for the command, a `title` for people and the directory name for `mod`. Give `icon` the path to a 15 px SVG relative to the app directory, such as `mods/my-mod/icon.svg`.
3. Add `shepherd-tabs.<id>` to the [command palette](../mods/shepherd-tabs/mod.json). The button and command both call `openScreen`.
4. For CLI access, add the ID to the `open` case and help text in [bin/shepherd](../bin/shepherd).
5. Reinstall the changed parts. Check that opening and closing the screen leaves the selected panel alone.

Reload the sidebar without the mod and check that the button disappears. Commands for missing screens do nothing.

## Add a docked panel

If the panel should stay open alongside Project or Preview, follow Maestro’s example. Add a hidden block at the end of `work-body`, after `sheet-right-margin`. Herdr can load the layout without the mod when the block starts hidden. In [Shepherd Tabs](../mods/shepherd-tabs/main.js), check that the mod is installed before running `layout.toggle` with the block ID. Read `hidden` from `layout()` to highlight the button when the panel is visible.

For a panel that shares the Project and Preview slot, use the existing stack. In [Shepherd.json](../layouts/Shepherd.json), add a block to the `children` array of `panel-body`. This example assumes you installed a mod named `build-log`.

```json
{ "id": "build", "type": "block", "content": { "mod": "build-log" } }
```

The block's position sets the button order. Its ID identifies the saved selection. To customize the button, add this entry to the `panels` object under the tabs block's `content.props`.

```json
{ "build": { "title": "Build log", "icon": "mods/build-log/log.svg" } }
```

Install the panel mod wherever you use this layout. Reinstall the layout with `sh install.sh --app-only`, then switch spaces and check that each space remembers its selection.

## Reuse a producer

A reader displays available data. A producer gathers or computes it. When another mod already publishes what you need, use the [app feeds](data.md#app-feeds) to avoid repeating that work.

Herdr loads relative imports from each mod's directory. In this repository, links point to a single implementation in `shared/`. The installer follows those links. For a standalone mod, copy the listed files and keep their relative paths intact.

| Files to copy | How to use them |
| --- | --- |
| [inventory.js](../shared/inventory.js) and [data.js](../shared/data.js) | Call `inventorySteps(spaces, panes, terminals, agents)`. Advance the iterator with `.next()` until `done` is true. Its final `value` holds the `desks` and `sites` maps. It yields every 128 terminals so you can resume on another frame. |
| [journal.js](../shared/journal.js) and [data.js](../shared/data.js) | Call `journal(localStorage, setShared)` once. Pass the returned function your agent list and `Date.now()` on each update. |
| [git.js](../shared/git.js) | Await `checkout(exec, { on, cwd })` for Git status on the selected machine. For repository paths and worktree identity alone, await `repository(exec, { on, cwd })`. |
| [usage.js](../shared/usage.js), [parse.js](../shared/parse.js) and [data.js](../shared/data.js) | One view creates `new Usage(cx)` and calls its `update(cx)` during render. It can query signed-in providers. Use the accounts feed when Shepherd Quota is already running. |

Run [the tests](benchmarks.md#run-the-tests) from the repository root. For an independent mod, also try it in a layout where no Shepherd view is loaded.
