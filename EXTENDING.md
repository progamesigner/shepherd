# Extending Shepherd

## Choose where a view belongs

**Independent screens** open over the workspace. Register a mod ID in [shared/screens.js](shared/screens.js). If the entry has an icon, the toolbar adds a button. Add a `shepherd-tabs.<id>` command to the [palette](mods/shepherd-tabs/mod.json). The button and command both call `openScreen`. To expose it in the CLI, add the ID to `shepherd open` and its help text in [bin/shepherd](bin/shepherd).

Herdr resolves the mod on the viewing machine. Shepherd checks for its manifest and entry point on each open. The external mod owns its content, actions and dependencies. Only Overview has a fallback. A missing Maestro installation leaves the workspace unchanged and shows an installation hint.

**Docked panels** stay with a space. Add a block under `panel-body.children` in [Shepherd.json](layouts/Shepherd.json). Its ID determines the saved selection and its position determines button order. For example, a mod installed as `build-log` can use this block.

```json
{ "id": "build", "type": "block", "content": { "mod": "build-log" } }
```

To customize the button, add `"build": { "title": "Build log", "icon": "mods/build-log/log.svg" }` to the tabs block's `content.props.panels`. A docked mod needs to be installed wherever that layout is used.

## Read data in an independent mod

[shared/data.js](shared/data.js) has no imports. Copy it into a mod alongside [examples/agent.js](examples/agent.js). Pass a Herdr terminal, its space and Herdr's `shared` function to `agentCard`. The fourth argument accepts a replacement source. Omit `shared` to read terminal labels alone.

```js
import { shared, terminals } from "herdr";
import { agentCard } from "./agent.js";

export function cards(space, members) {
  return terminals().filter(t => members.has(t.address)).map(t => agentCard(t, space, shared));
}
```

Keep the full terminal address, including the machine prefix. A missing or invalid JSON label reads as `null`. The [label reference](README.md#labels) describes the fields written by the CLI. These are the optional app feeds.

| Reader | Shared key | Value when available |
| --- | --- | --- |
| `accounts(shared)` | `shepherd.quota.accounts` | Accounts with provider, plan, users and windows. A window's `left` is a percentage or null when unknown. |
| `events(shared)` | `shepherd.events` | State changes in recording order. Each has a terminal address `id`, state `s` and time `at` in milliseconds. |
| `spaceGit(shared, id)` | `shepherd.spaces.git` | Branch, ahead, behind and dirty path count for a space, or null. |

Lists default to empty. Match an account with `accountFor(accounts(shared), terminal.address)`. A value of zero means exhausted. Hide unknown values. For a plain Herdr fallback, use the terminal's program, status and title.

## Reuse a producer

Each Herdr mod reads files from its own directory. Source links under `mods/` point to one implementation under `shared/`. The installer follows the links and copies regular files. To use these modules elsewhere, copy their relative imports as well.

- `inventory.js` and `data.js` join Herdr spaces, panes, terminals and agents. Advance `inventorySteps(spaces, panes, terminals, agents)` until it returns the maps `desks` and `sites`. It yields every 128 terminals so the caller can schedule another frame.
- `journal.js` and `data.js` record state changes. Call `journal(localStorage, setShared)` once and pass the returned function the agent list and `Date.now()` on each update.
- `git.js` exports `checkout(exec, { on, cwd })`. It reads Git status on the selected machine. The workspace list handles scheduling and publishes a summary by space.
- `usage.js`, `parse.js` and `data.js` combine quota labels and provider responses. A single owner creates `new Usage(cx)` and calls its `update(cx)` during render. This can query logged-in providers. When Shepherd Quota is running, read its accounts feed to avoid duplicate requests.

Run `node --test` from the repository root. The tests use temporary homes, stand-in CLIs and a simulated Herdr host.
