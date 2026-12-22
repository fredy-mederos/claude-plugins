# Week Pace

Two thin bars above the prompt that answer "am I spending my limits too fast?": the 5-hour window on the left and the week on the right.

```
5h ━━━━━━━━━━────│───────── 42%    7d ━━━━━━━━│───────────── 31%
```

- The fill and the number are what you've used of each limit.
- The `│` is the pace mark: where you'd be if you spent the limit evenly, which is how much of the window has gone by.
- Fill short of the mark is green: you're under the pace (up to 2 points over counts as on it). Past it, orange; 10 points past it or more, or with nothing left, red.

The readings come from Claude Code after each turn. The last ones are kept, so a new session shows the bars straight away, and the marks move every minute between turns. When the five hours run out, that bar is empty and has no mark until the next message starts a new window. Off a subscription (API key) there are no windows and nothing is drawn. On narrow windows the bars are shorter.

It isn't a theme, so it runs alongside whichever theme you have on (Matrix Rain included).

## Install

```bash
claude plugin install week-pace --marketplace fredy-mederos/claude-themes
```

In the desktop app: **+** next to the prompt box, **Plugins**, **Add plugin**, `week-pace`.
