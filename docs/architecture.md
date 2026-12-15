# How Shepherd fits together

[Home](../README.md) · [Build a mod](extending.md) · [Data reference](data.md)

Start with two questions. Which machine knows the answer? How long should the screen remember it?

An agent knows its own model and context. The computer running Herdr App knows which tab you selected. Those machines can be different. Shepherd keeps each decision close to the place that can make it.

## Where the code runs

| Location | Responsibility | Start here |
| --- | --- | --- |
| Agent machine | Read status line input, handle hooks and write terminal labels through `hc` | [CLI dispatcher](../bin/shepherd) and [helpers](../libexec/shepherd) |
| Viewing computer | Arrange the sidebar, active tab and right panel | [Layout](../layouts/Shepherd.json) and [toolbar](../mods/shepherd-tabs/main.js) |
| Inside a mod | Read labels, combine records or publish results for other views | [Data readers](../shared/data.js) and [producers](extending.md#reuse-a-producer) |
| During installation | Copy links as ordinary files so each mod can load its own imports | [Installer](../install.sh) |

The same computer can play both roles. A remote agent can report through herdr-core without a local copy of the layout. A viewer can show terminal names and states even when an agent has no reporting hook.

## Follow one usage update

1. On the agent machine, a status line sends JSON to `shepherd report`. The [reporter](../libexec/shepherd/report) writes `shepherd.session` and, when available, `shepherd.quota` on that terminal.
2. On the viewing computer, [Usage](../shared/usage.js) reads the labels. It groups reports by account, merges provider responses and matches terminal addresses to accounts.
3. [Shepherd Quota](../mods/shepherd-quota/main.js) shows the focused account. The app also makes the account list available under `shepherd.quota.accounts`.
4. Another mod can read that list with `accounts(shared)`. If the list is missing, the mod can still read the terminal's own quota label or display its state alone.

A terminal label travels with the terminal. An app feed is available to mods in that app. Keep the full machine prefix when matching addresses. Two connected machines can both have a terminal called `t7`.

## Choose how a view opens

| What should persist? | Example | Owner |
| --- | --- | --- |
| The view selected for a tab | Terminal or Chat | The layout's `conversation` stack and [Shepherd Tabs](../mods/shepherd-tabs/main.js) |
| The right panel selected for a space | Project or Preview | The layout's `panel-body` stack and [panel list](../mods/shepherd-tabs/panels.js) |
| Visibility of the right sidebar | Maestro | The layout's `maestro` block and [Shepherd Tabs](../mods/shepherd-tabs/main.js) |
| The workspace behind a temporary screen | Raven's Rest | [Screen registry](../shared/screens.js) and the external mod |

When the sidebar loads, Shepherd Quota checks for each mod in the screen registry. It shows the raven button only if Raven's Rest has both `mod.json` and `main.js`. The button, palette and CLI all check again before opening the dialog.

`shepherd open swarm` runs the palette command `shepherd-tabs.swarm`. It shares a handler with the **Maestro** toolbar button. The handler checks for `maestro/mod.json` and `maestro/main.js` on the viewing computer before calling `layout.toggle`. The button reads the block’s visibility from `layout()`, so it also reflects changes made outside the toolbar. Maestro opens its full view in a tab when you click **⤢**.

## Match a view to its mod

Each link opens the mod's entry point. The two previews have different owners.

| What you see | Mod ID |
| --- | --- |
| Sidebar search, sort and collapse controls | [`shepherd-brand`](../mods/shepherd-brand/main.js) |
| Machines, spaces and agent rows | [`workspace-agents`](../mods/workspace-agents/main.js) |
| Sidebar footer and Usage dialog | [`shepherd-quota`](../mods/shepherd-quota/main.js) |
| Toolbar, tab picker and screen actions | [`shepherd-tabs`](../mods/shepherd-tabs/main.js) |
| Header above a terminal pane | [`shepherd-pane`](../mods/shepherd-pane/main.js) |
| Right-click menus and badge editor | [`shepherd-menu`](../mods/shepherd-menu/main.js) |
| Conversation in place of the terminal | [`shepherd-chat`](../mods/shepherd-chat/main.js) |
| Files, Changes and History | [`shepherd-project`](../mods/shepherd-project/main.js) |
| Read-only file preview | [`shepherd-preview`](../mods/shepherd-preview/main.js) |
| Website and simulator screenshots | [`shepherd-live`](../mods/shepherd-live/main.js) |

## Find the place to change

| Change | Implementation | Check |
| --- | --- | --- |
| Sidebar rows, grouping or snooze | [Workspace Agents](../mods/workspace-agents/main.js) | [Sidebar tests](../mods/workspace-agents/test) |
| When to run Git and how to interpret its output | [Space scheduling](../mods/workspace-agents/spaces.js) and [Git reader](../shared/git.js) | [Data tests](../test/data.test.mjs) |
| A provider's quota format | [Parser](../shared/parse.js) | [Quota tests](../mods/shepherd-quota/test) |
| A conversation or its history limit | [Chat](../mods/shepherd-chat/main.js) and [transcript reader](../mods/shepherd-chat/reader.js) | [Chat tests](../mods/shepherd-chat/test) |
| A button, screen or installer path | [Extension guide](extending.md) | [Toolbar tests](../mods/shepherd-tabs/test) and [installation tests](../test/integration.test.mjs) |

Edit the source under `shared/` for changes used by several mods. Reinstall the affected part to update the copies Herdr loads. Run `node --test` at the repository root. The tests simulate Herdr, so check visual changes in the app as well.
