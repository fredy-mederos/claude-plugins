# talkback

When Claude finishes a turn, it says a short spoken recap out loud with your Mac's built-in voice, so you can look away while it works and hear when it's done. It also speaks a one-line alert when Claude is waiting for your permission.

Nothing to install: on a Mac it speaks with the **Spoken Content voice** you picked for the language of each recap (Siri voices included), through the system speech API. It works in the Claude desktop app's Code tab and in the terminal.

## Install

From a shell:

```bash
claude plugin install talkback --marketplace fredy-mederos/claude-plugins
```

In the desktop app: click **+** next to the prompt box, then **Plugins**, **Add marketplace** with `fredy-mederos/claude-plugins`, then **Add plugin**. Then set your voice (below) and run `/talkback test`.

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

Talkback detects the language of each recap and speaks it with the voice set for that language in System Settings → Accessibility → Spoken Content → System voice. Siri voices work: a Spanish recap with your Spanish Siri voice, an English one with your English Siri voice.

To set a voice per language: in Spoken Content, open the **System voice** menu, pick **Manage Voices…** to download the Siri voice you want (for example an English one), then choose the language in **System voice** and pick that voice. A language with no voice chosen there speaks with the Mac's default voice for it.

There is no voice setting in talkback itself. How it works: `hooks/speak.js` runs through `osascript -l JavaScript` and asks the system speech API (`AVSpeechSynthesizer`) for the language's voice. macOS `say` is not used because it ignores Spoken Content and cannot use Siri voices. Where the script cannot run (not a Mac), talkback falls back to the mod API's `$.audio.speak` and its default voice.

## Cost

`summary smart` makes one Haiku request per spoken recap, a few hundred tokens. It counts toward the session's usage. Use `summary quick` for no model calls.
