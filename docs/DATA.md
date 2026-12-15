# Shepherd data reference

[Home](../README.md) · [Build a mod](../EXTENDING.md) · [How data moves](ARCHITECTURE.md#follow-one-usage-update)

Use [shared/data.js](../shared/data.js) to read an agent's data without loading a Shepherd view. It has no imports. Copy it next to your mod's entry point.

## Terminal labels

Read these from `terminal.labels`. They travel with the terminal through herdr-core. For JSON objects, `label(terminal, key)` returns `null` for missing, malformed or non-object input. It doesn't validate individual fields. Read plain strings directly.

| Label | Who writes it | Value and behavior |
| --- | --- | --- |
| `shepherd.tab-name` | Agent or script | A short task name, up to 80 characters. Cleared after renaming. The older `herdr.tab-name` also works. |
| `shepherd.space-name` | Script launching a terminal | The space name on that machine. Shepherd finds or creates the space, sets `herdr.space` and clears the request. |
| `shepherd.pane-name` | User or agent | Text shown after the tab name. An empty value clears it. |
| `shepherd.badge` | Context menu or script | Plain text or `{"text":"Review","color":"#6699cc","url":"https://example.com"}`. Clear it to restore automatic badges. |
| `shepherd.issue` | Script | `{"n":42,"url":"https://example.com/issues/42"}` |
| `shepherd.ci` | Script | `{"state":"failed","url":"https://example.com/build/1"}`. With a pull request, the badge links to that request. |
| `shepherd.preview` | Script | An HTTP or HTTPS URL or a device suggestion such as `{"platform":"ios","target":"otter"}`. |
| `shepherd.session` | Reporter | Read with `session(terminal)`. See [Session](#session). |
| `shepherd.quota` | Reporter | Read with `quota(terminal)`. See [Quota](#quota). |
| `shepherd.handoff` | Sending terminal | Read with `handoff(terminal)`. The receipt has a local sender ID `from`, a `title` up to 120 characters and `at` in epoch milliseconds. |
| `shepherd.snooze` | Workspace Agents | `until` and `at` in epoch milliseconds, plus the original status in `from`. |

Shepherd also reads Herdr's `herdr.pinned`. To name the current tab, run this inside its terminal.

```sh
hc label "$HC_TERMINAL_ID" 'shepherd.tab-name=Review migration'
```

## Session

The [reporter](../libexec/shepherd/report) writes version 1. This shortened example shows a session using 40% of its context window.

```json
{
  "v": 1,
  "model": "Example",
  "effort": "medium",
  "ctx": 40,
  "tokens": 8000,
  "size": 20000
}
```

The agent supplies `ctx`. Use it as reported. `tokens` and `size` count tokens. `cache` is the prompt cache hit percentage. Other fields include `model_id`, `thinking`, `fast` and `pr`. A pull request has `n`, `url`, `state` and `kind`. Fields can be missing or null.

## Quota

A label reports **used** percentages. The app's account feed reports **left** percentages. For example, this terminal has used 35% of its five-hour window, leaving 65%. The missing weekly window tells us nothing about weekly usage.

```json
{
  "v": 1,
  "provider": "claude",
  "account": { "id": "example" },
  "at": 1800000000,
  "five_hour": { "used": 35, "resets": 1800018000 }
}
```

- The reporter writes `at` in epoch seconds. Claude's `five_hour` and `seven_day` use epoch seconds for `resets`.
- An account can include email, organization and seat details. Keep `plan` separate from account identity.
- Antigravity uses a `windows` array with `id`, `used` and an ISO reset time in `resets`. The language server can also supply `group`, `window` and a report source.
- The [parser](../shared/parse.js) converts reset times to milliseconds for the app. Treat zero as a known value. Hide an unknown percentage or show it as unavailable.

## App feeds

Herdr's `shared` function reads values published in the viewing app. Each feed is optional. These helpers also work when you omit the function or pass `undefined`.

| Reader | Key | Result |
| --- | --- | --- |
| `accounts(shared)` | `shepherd.quota.accounts` | Accounts ordered by urgency, or `[]`. Each has a provider, plan, users and windows. Each window has `label`, `left`, `resets`, `span` and `out`. |
| `events(shared)` | `shepherd.events` | State changes in recording order, or `[]`. Each has terminal address `id`, state `s` and time `at` in milliseconds. The journal trims to three days and 400 entries when appending. |
| `spaceGit(shared, id)` | `shepherd.spaces.git` | A space's branch, ahead and behind counts and dirty path count, or `null`. |

Use `accountFor(accounts(shared), terminal.address)` to match the full address, including its machine prefix. The shared key `shepherd.quota` stores provider responses inside the app. The terminal label of the same name holds one report. Prefer the account feed when displaying combined usage.
