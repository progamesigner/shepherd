# Working on Shepherd

Shepherd is a layout and a set of mods for Herdr App, plus a `shepherd` command that agents call to report what they are doing. Read README.md for what it offers, then docs/architecture.md for how a report travels from an agent to the sidebar.

## What good work looks like here

- Shepherd runs inside someone's working Herdr. Their Herdr has to keep working after an install, an update and a removal. The installer only copies files: it replaces the ones Shepherd owns and merges `keys.json`. Before it replaces content Shepherd did not write, it copies that to a new `.bak` file, and it never overwrites a backup. A change that widens what it touches puts the user's own layouts, mods and key bindings at risk.
- A terminal may hold hours of an agent's work, and a chat box may hold a prompt someone is still writing. Neither should ever be lost. Closing, renaming and moving are the user's decisions. When Shepherd does one itself, it first checks that nothing is running there. Chat drafts live in memory, so check what your change does to them when a tab switches or the mod reloads.
- People act on what the sidebar says. A stale or guessed status, context figure or quota is worse than an empty one, so show when a reading is old or missing.
- Agents and the app are often on different machines. What crosses between them goes through terminal labels in the formats of `core/protocol.js`, which other mods read too.
- Hooks and status lines run inside an agent's turn, many times a minute. Keep them fast, print only what the agent expects, and let them exit cleanly when `herdr-core` is absent.

## How to know a change is right

- `node --test tests/**/*.test.mjs tests/*.test.mjs` passes. For a bug, first write a test that fails because of it.
- Test installer changes in a temporary directory through `SHEPHERD_TARGET`, with a user's own files already in place. Ask before installing into the real home directory, because that replaces the files of the app the person is using.
- The tests draw views on a stub host, so they cannot show how a view looks. For anything visible, take a screenshot in Herdr App on each platform the change affects. The code branches on macOS, Windows and Linux for window buttons, sidebar width and file handling. Say which platforms you could not check.
- Herdr loads each mod from its own directory, so an installed mod must work alone.

## Writing the documentation

- When a user would see a difference, update the page in docs/ in the same change. The table in README.md lists the pages by task. docs/install.md lists every file the installer writes, so update it when that set changes.
- State limits plainly, such as an update that keeps no copy of the previous Shepherd version.
- Examples use invented machine names, addresses and accounts.
