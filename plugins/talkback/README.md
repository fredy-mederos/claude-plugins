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
| Claude's main turn ends (`turn.complete`) | The final answer becomes one or two spoken sentences and is read aloud. Interrupted turns and unattended runs (scheduled tasks, `claude -p`, SDK) stay silent, and so do subagents unless `subagents` is on. |
| `summary smart` (default) | One Haiku call per recap does it all: summarizes the answer, says it to you directly in the first person, and writes it in your `language` when one is set. Outcome first, no code, paths or URLs, and any question to you kept at the end. If the call fails, it falls back to `quick`. |
| `summary quick` | No model call: the answer's first sentences as written, with markdown, code, links and paths removed. No translation, no rewording. |
| `language` set to a locale | The Haiku call writes the recap in that language, even when Claude answered in another one, and the locale picks that language's voice. With `auto` (the default) it stays in the answer's language. |
| A subagent finishes, with `subagents on` | Its report becomes one spoken line, such as "The find the login code agent finished: it's in the auth module". Several finishing together are spoken one after another, and the main answer's recap cuts in. Agents a plugin started (reviews, classifiers) stay silent. |
| You send a new prompt | Any recap still being spoken stops. |
| Claude asks for a permission (`Notification` hook) | It says "Claude needs your OK to continue." Where an organization mod handles notifications first, this alert may not run. |

Settings are kept in the mod's own store, so they apply to every session.

## /talkback

| Command | Does |
|---|---|
| `/talkback` or `/talkback status` | Shows the settings |
| `/talkback on` / `off` / `toggle` | Master switch |
| `/talkback stop` | Stops speaking right now (works mid-turn) |
| `/talkback test` | Speaks a test line (in your language, when one is set) |
| `/talkback name Fredy` / `auto` | Who Haiku is speaking to; `auto` is your Mac account's name |
| `/talkback language es-ES` / `auto` | The language you hear: a locale such as `es-ES`, `es-MX`, `de`, `pt-BR`, or `auto` for the answer's own language |
| `/talkback length short\|normal\|detailed` | About 8, 15 or 30 seconds of speech |
| `/talkback summary smart\|quick` | One Haiku call (summary, speaking to you, your language), or first sentences as written with no model call |
| `/talkback after 30` | Speak only when the turn took 30 seconds or more (`0` = every answer) |
| `/talkback subagents on\|off` | Also speak when a subagent finishes (off by default) |
| `/talkback alerts on\|off` | The permission alert |

## The voice

Talkback detects the language of each recap and speaks it with the voice set for that language in System Settings → Accessibility → Spoken Content → System voice. Siri voices work: a Spanish recap with your Spanish Siri voice, an English one with your English Siri voice.

To set a voice per language: in Spoken Content, open the **System voice** menu, pick **Manage Voices…** to download the Siri voice you want (for example an English one), then choose the language in **System voice** and pick that voice. A language with no voice chosen there speaks with the Mac's default voice for it.

There is no voice setting in talkback itself. How it works: `hooks/speak.js` runs through `osascript -l JavaScript` and asks the system speech API (`AVSpeechSynthesizer`) for the language's voice. macOS `say` is not used because it ignores Spoken Content and cannot use Siri voices. Where the script cannot run (not a Mac), talkback falls back to the mod API's `$.audio.speak` and its default voice.

## Speaking to you

Sometimes an answer talks about you instead of to you: "I told the user it is doable", "I told Fredy this was doable", "He wants the tests fixed". Every recap's Haiku call is told who is listening, by name, and that any mention of that name, "the user", "he", "she" or "they" means you. So it says it to you directly, as a teammate would: "Yes, it's doable", "I sent you the data".

The name comes from your Mac account (the full name `id -F` prints), with nothing to set up. To check or change it:

```
/talkback name            # who Haiku thinks it is speaking to
/talkback name Freddy     # use this name instead
/talkback name auto       # back to your Mac account's name
```

Give the name Claude calls you by in its answers. Haiku also catches the first name on its own: "Fredy Mederos" covers "Fredy".

## Language

By default (`/talkback language auto`) a recap is spoken in the language Claude answered in. To always hear one language, set a locale:

```
/talkback language es-ES
```

Now even an English answer is spoken in Spanish: Haiku writes the recap in Spanish, and talkback hands `es-ES` to the speech API, so you hear your Spoken Content voice for Spanish (Spain). Give the region when it matters: `es-MX` speaks with a Mexican voice, `es` or `es-ES` with a voice from Spain. Pick a good voice for that language in Spoken Content (above), or the Mac's basic voice for it reads the recap.

This changes only what you hear. The written reply stays in the language Claude wrote it in; to have Claude itself answer in Spanish, set `"language": "spanish"` in your Claude Code settings.

Translation happens in the same Haiku call as the summary, so a language costs nothing extra. `summary quick` makes no call, so it isn't translated. If the call fails, the recap is spoken as written, with the voice for the language it is in.

## Cost

`summary smart` makes one Haiku request per spoken recap (each subagent's too, with `subagents on`), short answers included, a few hundred tokens and about a second before it speaks. It counts toward the session's usage. `summary quick` makes no model calls.
