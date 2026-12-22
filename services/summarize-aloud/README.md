# Summarize aloud

Select a long text in any Mac app, right-click, choose **Services → Summarize aloud**, and hear what it's about in [talkback](../../plugins/talkback/)'s voice: the main point first, then what you need to do or decide.

## Install

You need Claude Code, signed in. Then, from this folder:

```bash
./install
```

Run it again after changing something here or updating talkback: it copies the script and talkback's `speak.js` to `~/Library/Application Support/talkback/summarize-aloud`, and the service to `~/Library/Services`. `./install --uninstall` removes both.

For a keyboard shortcut: System Settings → Keyboard → Keyboard Shortcuts → Services → Text → Summarize aloud. In an app whose right-click menu has no Services, use that shortcut, or the app's own menu (next to the Apple menu) → Services.

## How it works

| When | What happens |
|---|---|
| You choose it | A soft sound, then about three seconds later the summary: three short sentences at most, in the text's own language. |
| You choose it again on the same text | It stops. |
| You choose it on another text | It drops the first one and summarizes the new one. |
| Claude is talking | It waits its turn, in the same queue as talkback's recaps. |
| A microphone is in use, as on a call | It waits, like talkback. After two minutes it shows the summary as a notification instead. |
| It can't summarize | It says why: signed out, usage limit reached, too slow, Claude Code missing. |
| The text is over 100,000 characters | It covers the first part, and says so. |

The summary is one Haiku call through your own Claude Code login (`claude -p`), so the selected text goes to Claude under your account and counts toward your usage. It runs in safe mode with no tools, so instructions hidden in a text can't make it do anything. The start of each summary is written to `~/Library/Caches/talkback/talkback.log` on your Mac, beside talkback's own.

## Test

`./test` installs into a throwaway home folder and checks everything above with a stand-in for Claude, silently.
