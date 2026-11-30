# talkback

When Claude finishes a turn, it says a short spoken recap out loud with your Mac's built-in voice, so you can look away while it works and hear when it's done. It also speaks a one-line alert when Claude is waiting for your permission.

Nothing to install: it uses macOS `say` through the mod API (`$.audio.speak`), always with the Mac's **system voice**. It works in the Claude desktop app's Code tab and in the terminal.

## Install

From a shell:

```bash
claude plugin install talkback --marketplace fredy-mederos/claude-themes
```

In the desktop app: click **+** next to the prompt box, then **Plugins**, **Add marketplace** with `fredy-mederos/claude-themes`, then **Add plugin**. Then set your voice (below) and run `/talkback test`.

## How it works

| When | What happens |
|---|---|
| Claude's main turn ends (`turn.complete`) | The final answer becomes one or two spoken sentences and is read aloud. Subagent turns, interrupted turns and unattended runs (scheduled tasks, `claude -p`, SDK) stay silent. |
| `summary smart` (default) | A small Haiku call rewrites the answer as speech: outcome first, no code, paths or URLs, and any question to you kept at the end. Short plain answers skip the call. If the call fails, it falls back to `quick`. |
| `summary quick` | No model call: the answer's first sentences, with markdown, code, links and paths removed. |
| You send a new prompt | Any recap still being spoken stops. |
| Claude asks for a permission (`Notification` hook) | It says "Claude needs your OK to continue." Where an organization mod handles notifications first, this alert may not run. |

Settings are kept in the mod's own store, so they apply to every session.

## /talkback

| Command | Does |
|---|---|
| `/talkback` or `/talkback status` | Shows the settings |
| `/talkback on` / `off` / `toggle` | Master switch |
| `/talkback stop` | Stops speaking right now (works mid-turn) |
| `/talkback test` | Speaks a test line |
| `/talkback length short\|normal\|detailed` | About 8, 15 or 30 seconds of speech |
| `/talkback summary smart\|quick` | Haiku rewrite, or first sentences with no model call |
| `/talkback after 30` | Speak only when the turn took 30 seconds or more (`0` = every answer) |
| `/talkback alerts on\|off` | The permission alert |

## The voice

There is no voice setting in talkback on purpose: it always speaks with the system voice, set in System Settings → Accessibility → Spoken Content → System voice. Pick a **Siri** voice there to hear Siri. Apps can't choose a Siri voice by name, but `say` with no voice given uses whatever the system voice is.

## Cost

`summary smart` makes one Haiku request per spoken recap, a few hundred tokens. It counts toward the session's usage. Use `summary quick` for no model calls.
