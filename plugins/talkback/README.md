# talkback

When Claude finishes a turn, it says a short spoken recap out loud with your Mac's built-in voice, so you can look away while it works and hear when it's done. It also speaks a one-line alert when Claude is waiting for your permission. Optionally, you can answer the recap out loud: your reply is transcribed on your Mac and sent to the thread.

Nothing to install for the recaps (replying by voice needs whisper.cpp, below): on a Mac it speaks with the **Spoken Content voice** you picked for the language of each recap (Siri voices included), through the system speech API. It works in the Claude desktop app's Code tab and in the terminal.

## Install

From a shell:

```bash
claude plugin install talkback --marketplace fredy-mederos/claude-plugins
```

In the desktop app: click **+** next to the prompt box, then **Plugins**, **Add marketplace** with `fredy-mederos/claude-plugins`, then **Add plugin**. Then set your voice (below) and run `/talkback test`.

## How it works

| When | What happens |
|---|---|
| Claude's main turn ends (`turn.complete`) | The final answer becomes one or two spoken sentences and is read aloud. Interrupted turns and unattended runs (scheduled tasks, `claude -p`, SDK) stay silent, and so do subagents unless `subagents` is on. A session a Project channel drives speaks in the desktop app, though Claude Code marks it unattended: you follow it like any other thread. |
| `summary smart` (default) | One Haiku call per recap does it all: summarizes the answer, says it to you directly in the first person, and writes it in your `language` when one is set. Outcome first, no code, paths or URLs, and any question to you kept at the end. If the call fails, it falls back to `quick`. |
| `summary quick` | No model call: the answer's first sentences as written, with markdown, code, links and paths removed. No translation, no rewording. |
| `language` set to a locale | The Haiku call writes the recap in that language, even when Claude answered in another one, and the locale picks that language's voice. With `auto` (the default) it stays in the answer's language. |
| A subagent finishes, with `subagents on` | Its report becomes one spoken line, such as "The find the login code agent finished: it's in the auth module". Several finishing together are spoken one after another, and the main answer's recap cuts in. Agents a plugin started (reviews, classifiers) stay silent. |
| Several threads finish around the same time | They share one voice: each recap waits its turn, from any Claude session on this Mac. One that follows another thread's says which topic it's about first: "Also, about the VPN access: …". |
| A turn took 30 seconds or more | You may have moved on, so the recap names its topic first: "About the iOS release: the push is up." |
| An app is recording from a microphone, as on a call, muted or not (`mic on`, the default) | A recap waits until it's free, and one being spoken pauses at the end of the word, then goes on a second after the mic is free. |
| You send a new prompt | That thread's recap stops, spoken or waiting. Other threads' recaps keep their turn. A turn that something else starts (a background task finishing, a scheduled task, another session's message) doesn't stop anything, and a newer recap from the same thread waits for the one playing. |
| One thread picked with `/talkback only here` | Only that thread speaks. The others stay silent, except for their permission alerts. |
| A main recap ends, with `listen on` | A chime, then the mic listens: what you say is turned into text on your Mac and sent to that thread as your own message. Silence, noise and "cancel" are never sent. |
| Claude asks for a permission (`Notification` hook) | It says "Claude needs your OK to continue." If another thread was picked with `only here`, it says "Another thread needs your OK to continue." Where an organization mod handles notifications first, this alert may not run. |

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
| `/talkback mic on\|off` | Wait and pause while a microphone is in use (on by default) |
| `/talkback listen on\|off` | After a recap, listen for your spoken reply and send it to that thread (off by default; see Replying by voice) |
| `/talkback listen test` | Listen once and show what was heard, without sending it |
| `/talkback only here` | Only this thread speaks; every other thread stays silent (see One thread only) |
| `/talkback everywhere` | Every thread speaks again |
| `/talkback alerts on\|off` | The permission alert |
| `/talkback alerts all\|here` | With one thread speaking: every thread's permission alerts (default), or only that thread's |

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

## Several threads

Every Claude session on this Mac, desktop or terminal, speaks through one shared queue (`~/Library/Caches/talkback`), so two threads never talk over each other. The oldest recap speaks and the rest wait.

## One thread only

If you work through one thread that hands requests to other threads and relays their results (a "switchboard"), you would hear each result twice: once from the thread that did the work and once from the switchboard. Run this in the switchboard thread:

```
/talkback only here
```

Now only that thread speaks. Recaps from every other thread, and from their subagents, stay silent, with no Haiku call. `/talkback status` in any thread shows which thread speaks, by its folder and id. To hear every thread again, run `/talkback everywhere` in any thread.

Permission alerts are the exception. The switchboard can't tell when another thread is waiting for your OK, so those threads still speak their alert, as "Another thread needs your OK to continue." To mute those too, run `/talkback alerts here`. `/talkback alerts all` brings them back.

The choice is kept in `~/Library/Application Support/talkback/speaker.json`, which every thread reads before each recap. So it applies at once to threads that are already running, with no restart. In the desktop app the thread is known by the app's own id for it, which stays the same through `/clear` and an app restart. In a terminal it is known by the session id, which `/clear` replaces, so run `/talkback only here` again after a `/clear`. If the chosen thread is deleted, the others stay silent until you run `/talkback only here` somewhere else or `/talkback everywhere`.

## Replying by voice

With `/talkback listen on`, you can answer a recap out loud. When the recap ends, a chime plays and the microphone opens:

1. Start talking within 8 seconds. If you don't, it stops listening and nothing happens.
2. When you stop for 2.5 seconds, a second tone plays. A reply can be up to a minute long.
3. Your words are turned into text on your Mac and sent to that thread as your own message, as if you had typed them. Claude carries on from there, and its next recap listens again.

What keeps it safe:

- Nothing leaves your Mac except the text, which goes to the thread like anything you type. The recording is deleted right after it's transcribed.
- Silence and background noise are never sent. Talking has to be clearly louder than the room for half a second, and what Whisper writes on silence ("[BLANK_AUDIO]", "Thanks for watching") is dropped.
- Saying only "cancel", "never mind", "forget it", "cancela", "olvídalo" or "déjalo" drops the reply.
- Typing in that thread while it listens or transcribes cancels the voice reply.
- It listens only after a thread's main recap, never after a subagent's or a permission alert. Voice can't approve permissions: those still need a click.
- It doesn't listen while another app uses a microphone (a call, dictation). While it listens, other threads' recaps wait, so nothing talks into the open mic.
- With `/talkback only here`, only that thread listens.

The microphone: it records from your default input. When that is Bluetooth headphones such as AirPods, it records from the Mac's built-in microphone instead, so the headphones don't drop into their low-quality call mode. The first time, macOS asks whether Claude may use the microphone.

Setting it up: transcription runs on your Mac with [whisper.cpp](https://github.com/ggml-org/whisper.cpp) and a speech model of about 550 MB, installed once:

```bash
brew install whisper.cpp
mkdir -p ~/"Library/Application Support/talkback/models"
curl -L -o ~/"Library/Application Support/talkback/models/ggml-large-v3-turbo-q5_0.bin" https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q5_0.bin
```

`/talkback listen on` checks for both and tells you what's missing. Any `ggml-*.bin` model in that folder works; a `turbo` one is used first. The large-v3-turbo model handles English and Spanish, names and coding terms well, and takes about a second per reply on Apple silicon. Whisper detects the language you speak, or uses `/talkback language` when that is set. It runs only for a reply: no server, no open port. To try it, run `/talkback listen test`. It speaks a line, listens once and shows what it heard, without sending anything.

The log has a line for each reply: what was heard and whether it was sent, cancelled or dropped.

## Numbers and IDs

A recap is meant to be heard, so it never reads out IDs: no ticket keys or numbers, pull request, build or job numbers, commit hashes or ports. It says what the thing is instead: "the ticket", "your pull request", "the nightly build". Short versions are fine ("version 4.12"); of a long one you hear only the first two parts. Small counts stay ("three tests failed"), and big ones are rounded ("about fifteen thousand sessions").

Haiku is told this, and a filter in talkback catches what slips through, also in `summary quick`, which reads the answer as written: it drops hashes, ticket keys, "#4521" references and PR or build numbers, and cuts long versions to their first two parts. Long plain numbers are left to Haiku, since only it can tell a count from an ID.

## Knowing what a recap is about

"Yes, the push is up": which push? Each recap's Haiku call also names its topic in a few words, in your language, from what you asked in that thread (your first request there and the latest few) and the answer: the task or project, not the latest step. It's "About the iOS release", not "About the push".

The topic is said first when you may have lost track:

- after a turn of 30 seconds or more: "About the iOS release: the push is up."
- right after another thread's recap: "Also, about the VPN access: IT approved it."

Quick back-and-forth in one thread stays short, with no topic. Without a topic (`summary quick`, or the call failed) a recap that follows another thread's starts "Also, from another thread:". After a restart, a thread's topic comes from the requests sent since then and the answer.

Typing in a thread stops that thread's recap, spoken or waiting; the next thread's goes on a few seconds later. A recap that can't start within 2 minutes is dropped as old news.

## The microphone

With `/talkback mic on` (the default), talkback won't talk over an open microphone. While any app is recording from a microphone, as when you dictate or are on a call, a recap waits, and one being spoken pauses at the end of the word, then goes on once the mic has been free for a second. A recap still waiting after 2 minutes is dropped, so a long call stays quiet.

Bluetooth headphones such as AirPods switch to a low-quality phone mode while their mic is open, and take a few seconds to switch back after the call. Anything played then sounds metallic, so after the mic closes talkback also waits for the headphones to leave that mode, 8 seconds at most.

Being muted in the call doesn't matter: call apps such as Meet in Chrome keep the microphone open while you're muted, and that's what talkback looks at. It asks macOS (CoreAudio, macOS 14 or later) which apps are recording and from which inputs, a check of about 30 ms twice a second while a recap waits or speaks. No permission is needed, and it never listens itself.

It knows when a microphone is open, not when you speak: talking out loud with no dictation or call doesn't pause it. Sound playing (music, a video) doesn't hold it either. Apps that record only from a virtual input (screen sharing apps' sound devices) are ignored, so they can't keep it quiet.

## The log

`~/Library/Caches/talkback/talkback.log` has a line when each recap starts speaking and one when it ends, with the thread it came from (the first characters of its session id) and anything that happened: waited in line, held or paused for the mic, dropped. A "speaking" line with no "done" after it was cut off, because you typed in that thread or ran `/talkback stop`. The file stays under 256 KB.

```
2026-12-01 13:11:29 [16eb3a6c] speaking: "About the iOS images: the console is recording…"
2026-12-01 13:11:34 [16eb3a6c] done after 4.2s (paused for the mic; went on after 2.2s)
```

## Language

By default (`/talkback language auto`) a recap is spoken in the language Claude answered in. To always hear one language, set a locale:

```
/talkback language es-ES
```

Now even an English answer is spoken in Spanish: Haiku writes the recap in Spanish, and talkback hands `es-ES` to the speech API, so you hear your Spoken Content voice for Spanish (Spain). Give the region when it matters: `es-MX` speaks with a Mexican voice, `es` or `es-ES` with a voice from Spain. Pick a good voice for that language in Spoken Content (above), or the Mac's basic voice for it reads the recap.

This changes only what you hear. The written reply stays in the language Claude wrote it in; to have Claude itself answer in Spanish, set `"language": "spanish"` in your Claude Code settings.

Translation happens in the same Haiku call as the summary, so a language costs nothing extra. `summary quick` makes no call, so it isn't translated. If the call fails, the recap is spoken as written, with the voice for the language it is in.

## Cost

`summary smart` makes one Haiku request per spoken recap (each subagent's too, with `subagents on`), short answers included, a few hundred tokens and about a second before it speaks. It counts toward the session's usage. `summary quick` makes no model calls. Replying by voice makes no model calls either: Whisper runs on your Mac. Threads silenced by `/talkback only here` make no calls.
