# Shepherd data reference

[Home](../README.md) · [Architecture](architecture.md) · [Extending](extending.md)

Use [`core/protocol.js`](../core/protocol.js) to read Shepherd terminal labels and app feeds without mounting any Shepherd view. It has zero external imports.

## Terminal labels

Terminal labels travel with each terminal through `herdr-core`. `label(terminal, key)` returns `null` for missing, malformed, or non-object JSON.

| Label | Writer | Value |
| --- | --- | --- |
| `shepherd.tab-name` | Agent or script | Short tab name (up to 80 chars) on a live pane terminal, cleared after renaming; background children are ignored, and inactive screens defer to the active view to avoid layout conflicts. `herdr.tab-name` is also honored. |
| `shepherd.space-name` | Launch script | Target space name on that machine; Shepherd finds or creates it (deferring on inactive screens), sets `herdr.space`, and clears the label. |
| `shepherd.pane-name` | User or agent | Pane label shown after the tab name. Set empty to clear. |
| `shepherd.issue` | Script | `{"n":42,"url":"https://example.com/issues/42"}`. |
| `shepherd.ci` | Script | `{"state":"failed","url":"https://example.com/build/1"}`. |
| `shepherd.preview` | Script | `http(s)` URL or `{"platform":"ios","target":"mac"}`. |
| `shepherd.chat-server` | `shepherd chat <agent>` | Session ID (16 hexadecimal characters) for the terminal’s local Chat socket. Empty when the session ends normally. |
| `shepherd.session` | `shepherd hook` | Version 1 session JSON; read with `session(terminal)`. |
| `shepherd.activity` | `shepherd event emit` / hooks | Version 2 projected activity snapshot; read with `activity(terminal)`. |
| `shepherd.handoff` | `shepherd act <id> handoff` | `{"from":"t7","title":"...","at":1800000000000}`; read with `handoff(terminal)`. |
| `shepherd.snooze` | Workspace sidebar | `{"until":ms,"from":"status","at":ms}`; read with `snooze(terminal)`. |

## Session schema (`shepherd.session`)

```json
{
  "v": 1,
  "model": "Claude Opus",
  "effort": "medium",
  "thinking": false,
  "fast": false,
  "ctx": 40,
  "ctx_at": 1800000000000,
  "tokens": 80000,
  "size": 200000,
  "model_id": "claude-opus-4",
  "cache": 85
}
```

Session writers can set `compact_at` to a positive integer token threshold within `size`. Transcript hooks forward `context_window.compact_at` when supplied. Omit it when the threshold is unknown. Shepherd never infers it from a rounded percentage.

`ctx_at` is the context source record's epoch-millisecond timestamp, or null when unavailable. Older CLI versions omit it. The `fast` and `thinking` flags are true when the harness explicitly enables the mode or, without a switch, when the latest response shows it. False can also mean the harness omitted the signal. The hook session cache and terminal label contain no reasoning text. See [agent setup](integrations.md#activity-hooks-protocol-v2) for source limits.

## Account quota

The CLI returns **used** percentages after provider normalization. The app and the `shepherd.quota.accounts` feed show the percentage **left** (`100 - used`). [`core/providers.js`](../core/providers.js) normalizes reset timestamps to epoch milliseconds and handles provider-specific window shapes (Claude `five_hour`/`seven_day`/per-model, Codex `primary_window`/`secondary_window`, Copilot `quota_snapshots`, OpenCode Go `rolling`/`weekly`/`monthly`, Antigravity `windows` buckets).

## Activity schema (`shepherd.activity`)

Materialized by [`core/activity.js`](../core/activity.js) from the per-terminal rolling NDJSON event log (`$XDG_CACHE_HOME/shepherd/events/<session>-<terminal>.ndjson`, where `<session>` is `$HC_SESSION` or `default`, and the cache directory falls back to `~/.cache`). The log is cut back to its latest 500 events whenever it passes 600. Shared by Shepherd, Raven's Rest, and Maestro without modifying `herdr-core`. Consumers send structured responses, prompts, cancellations, and handoffs back through `shepherd act <terminal> respond|prompt|cancel|handoff` (with `--id <request_id>` stale-attention guards).

```json
{
  "v": 2,
  "phase": "working",
  "turn": 3,
  "tool": { "id": "u1", "kind": "edit", "name": "Edit", "summary": "core/protocol.js", "path": "core/protocol.js", "at": 1800000000000 },
  "attention": null,
  "last_error": null,
  "streak": 0,
  "touched": ["core/protocol.js"],
  "checks": [{ "name": "node --test", "ok": true, "summary": "35 pass", "at": 1800000000000 }],
  "caps": { "respond_attention": "pty_keys", "send_prompt": "pty", "cancel_turn": "pty" },
  "seq": 14,
  "at": 1800000000000
}
```

## App feeds (`herdr.shared`)

| Reader (`core/protocol.js`) | Key (`SHARED`) | Value |
| --- | --- | --- |
| `accounts(shared)` | `shepherd.quota.accounts` | Accounts sorted by urgency, with `users` (full terminal addresses) and `windows` (`label`, `left`, `resets`, `span`, `out`). |
| `events(shared)` | `shepherd.events` | Agent state transitions (up to 400 entries / 3 days). |
| `reviewFor(shared(SHARED.checkouts), pane)` | `shepherd.git.checkouts` | Local branch, worktree flag, ahead, behind, changed file counts and reading time by machine and working directory. |
| `reviewFor(shared(SHARED.reviews), pane)` | `shepherd.git.reviews` | Branch, PR or MR and CI for a checkout. Pass this feed as the fifth argument to `inventorySteps` to include PR details. |
| `spaceGit(shared, id)` | `shepherd.spaces.git` | Legacy snapshot of the first folder in a space. Use the checkout feed for individual panes. |

Always match full terminal addresses (including machine prefix) using `accountFor(accounts(shared), terminal.address)`.
