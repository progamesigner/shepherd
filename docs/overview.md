# Built-in Overview

[Home](../README.md) · [Workspace](workspace.md) · [Agent setup](integrations.md)

Click the grid below the sidebar or choose **Open Overview**. With Raven's Rest installed, that action opens Raven's Rest instead. This guide describes Shepherd's built-in screen.

## Find who needs you

Each machine has a column. Its spaces follow the sidebar order. Open **Quiet machines** to see inactive or offline machines. **Hidden terminals** includes terminals running in herdr-core without a space.

| Mark | Meaning |
| --- | --- |
| Amber **!** | The agent needs your decision. |
| Green dot | The agent is working. |
| Blue **✓** | Work finished while you were away. |
| **z** | The agent is idle. |
| Red warning | Check for an error, exhausted quota or a shared checkout. |
| **$** | A plain terminal. |

Icons move briefly when their state changes. Agents idle for over 30 minutes with no children move to the bottom of their card. Hover for a name or click to open the agent. Use the filters to narrow the view to waiting agents, working agents, shared checkouts or hidden terminals.

## Catch up

After more than a minute away, **While you were away** shows up to 30 changes, oldest first. Repeated work and completion cycles share one row. Click an event to open the agent. With no [event history](data.md#app-feeds), Overview shows only each agent's last change.

**Quota** lists accounts in order of urgency. Click one to highlight its agents. Click again or press **Esc** to clear the filter. The red quota button in the header flags accounts with less than 20% left.

## Reply or send work elsewhere

1. Select an agent. Its drawer shows the machine, terminal address, parent, model, context and quota when available.
2. Read the latest reply. For a numbered question, press the matching digit. Use **Type something** for a custom answer or **Chat about this** to discuss it.
3. Choose a recipient in the reply box. You can message the agent, its parent or a child. You can also start a child from a template on that machine.
4. Choose **Send & next** to move to another waiting agent, or **Forward…** to send a note and the current screen to a different agent.

A delivery briefly highlights the recipient. A confirmed launch message counts as a delivery from the parent. To record a later delivery on the same core, run this in the sending terminal **after** the recipient has received the task.

```sh
shepherd handoff t7 "Review the migration"
```

This command records a receipt. Use **Forward…** or your usual messaging tool to send the task itself.

## Inspect or manage work

Click the changed file count to browse changes and preview a file. Click the pull request to open it. The Git summary refreshes every ten seconds. A green edge means clean, amber means changed and red means the checkout is shared.

Right-click an agent to open its terminal, peek, rename the tab, interrupt work or start another terminal or agent. **End** asks for confirmation and also ends sub-agents. Right-click a space to rename or close it, or a machine to create a space.

## Keyboard shortcuts

| Key | Action |
| --- | --- |
| **/** | Search by agent, space, machine, program or activity |
| **↑ ↓** and **Enter** | Select and open a result or menu item |
| **← →** | Move between machines |
| **N** | Open the agent waiting longest |
| **J / K** | Step through waiting agents |
| **M** or **Shift+F10** | Open the selected agent's menu |
| **Enter** in the drawer | Focus the reply box |
| **?** | See all shortcuts |
| **Esc** | Dismiss search, menu, drawer or account selection before leaving Overview |
