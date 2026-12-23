# Extending Shepherd

[Home](../README.md) · [Architecture](architecture.md) · [Data reference](data.md) · [Install](install.md)

## Read terminal data in a standalone mod

[`core/protocol.js`](../core/protocol.js) and [`examples/agent.js`](../examples/agent.js) work without mounting any Shepherd view. Try it from the repository root:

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

## Register an overlay screen

1. Install the external mod under `~/.config/herdr-app/mods/<mod>/` with `mod.json` and `main.js`.
2. Add an entry to [`core/screens.js`](../core/screens.js).
3. Add `shepherd-workspace.<id>` to [`mods/shepherd-workspace/mod.json`](../mods/shepherd-workspace/mod.json).
4. Add the ID to the `open` command in [`cli/shepherd.mjs`](../cli/shepherd.mjs).

## Add a docked right panel

Add a block to `panel-body.children` in [`layouts/Shepherd.json`](../layouts/Shepherd.json) and an optional label/icon entry under `tabs.content.props.panels`, then reinstall with `sh install.sh --app-only`.

## Reuse core producers

| Module | Purpose |
| --- | --- |
| [`core/inventory.js`](../core/inventory.js) | Generator `inventorySteps(spaces, panes, terminals, agents)` yielding every 128 terminals, plus `delivery()`. |
| [`core/journal.js`](../core/journal.js) | State transition log published to `shepherd.events`. |
| [`core/git.js`](../core/git.js) | Non-locking `status()`, `repository()`, and `checkout()`. |
| [`core/providers.js`](../core/providers.js) | Agent detection, plan normalization, and quota window parsers. |
