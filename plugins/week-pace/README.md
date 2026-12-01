# Week Pace

A bar above the prompt that answers "am I spending my weekly limit too fast?".

```
Semana ██████┃█░░░░░░░░░░░░░ 30% · ritmo 21% · +9 por encima · ~13%/día · reinicia en 5d 12h
```

- The bar is the whole week's limit (the `seven_day` window of a Claude subscription).
- The fill is what you've used. The `┃` is the pace line: where you'd be if you spent the limit evenly over the week, which is how much of the week has gone by since the last reset.
- Fill past the `┃` is red: you're ahead of pace. A faint green stretch before it is what you could still have spent by now.
- `+9 por encima` / `12 por debajo` / `al ritmo`: points above or below the pace line (within 2 counts as on pace).
- `~13%/día`: what's left divided by the days until the reset, to end the week right at 100%.
- `reinicia en …`: time until the window resets.

The reading comes from Claude Code after each turn. The last one is kept, so a new session shows the bar straight away, and the pace line moves every minute between turns. Off a subscription (API key) there is no weekly window and nothing is drawn. On narrow windows the last two parts are left out.

It isn't a theme, so it runs alongside whichever theme you have on (Matrix Rain included).

## Install

```bash
claude plugin install week-pace --marketplace fredy-mederos/claude-themes
```

In the desktop app: **+** next to the prompt box, **Plugins**, **Add plugin**, `week-pace`.
