import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Reading, Readings } from '../types'
import { fiveHourPace, merge, runs, weekPace } from './pace'
import type { Cell, Pace, Status } from './pace'

// week-pace: a row above the prompt with the two limits as thin bars.
//
//   5h ━━━━━━│━────────── 42%    7d ━━━───│────────── 18%
//
// The fill is what you've used; the │ is where you'd be if you spent the limit
// evenly over the window (how much of it has gone by). The fill's colour says
// the same: blue up to the mark, orange past it, red far past it.
//
// Data: session.measure hands the rate-limit windows after each turn. The last
// readings live in $.store so a new session shows them at once, and a
// one-minute timer moves the marks between turns. Off a subscription there are
// no windows and nothing is drawn.

type $ = EngineInterface

// Change the key when Readings changes shape: stored values outlive reloads.
const STORE_KEY = 'readings-2'
// Up to 0.2.0: the week's Reading alone.
const OLD_STORE_KEY = 'reading-1'
const MINUTE = 60_000

const NONE: Readings = { fiveHour: null, week: null }

const readings = atom({ plugin: 'week-pace', key: 'readings' } as const, NONE)
const tick = atom({ plugin: 'week-pace', key: 'tick' } as const, 0)

const GLYPH: Record<Cell, string> = { fill: '━', track: '─', mark: '│' }
const COLOR: Record<Status, 'suggestion' | 'warning' | 'error'> = {
  under: 'suggestion',
  over: 'warning',
  farOver: 'error',
}

function asReading(v: unknown): Reading | null {
  if (v === null || typeof v !== 'object') return null
  const r = v as Record<string, unknown>
  const isReading =
    typeof r.percentUsed === 'number' && typeof r.resetsAt === 'number' && typeof r.seenAt === 'number'
  return isReading ? (v as Reading) : null
}

async function stored($: $): Promise<Readings> {
  const v = await $.store.get(STORE_KEY)
  if (v !== null && typeof v === 'object') {
    const r = v as Record<string, unknown>
    return { fiveHour: asReading(r.fiveHour), week: asReading(r.week) }
  }
  return { fiveHour: null, week: asReading(await $.store.get(OLD_STORE_KEY)) }
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const { rateLimits } = await $.session.usage()
    const now = await $.clock.now()
    const last = await stored($)
    await update($, readings, () => merge(last, rateLimits, now))

    // The marks move with the clock, not only when a turn ends.
    $.clock.every(MINUTE, () => {
      void update($, tick, n => n + 1)
    })
    return next(e)
  })

  on('session.measure', async ($, e, next) => {
    if (e.changed.includes('rateLimits')) {
      const now = await $.clock.now()
      const fresh = merge(await read($, readings), e.rateLimits, now)
      await update($, readings, () => fresh)
      await $.store.set(STORE_KEY, fresh)
    }
    return next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const { fiveHour, week } = await read($, readings)
    await read($, tick)
    if ((fiveHour === null && week === null) || e.props.hasSurvey) return next(e)

    const now = await $.clock.now()
    const columns = e.props.bodyColumns
    const width = columns >= 80 ? 24 : columns >= 50 ? 14 : 8
    const { Box, Text } = $.ui.resolve(e)

    // The desktop app's own usage bars paint with these two keys.
    const isDesktop = e.surface === 'desktop'
    const fill = isDesktop ? 'rate_limit_fill' : COLOR.under
    const track = isDesktop ? 'rate_limit_empty' : 'promptBorder'

    // Only a border rounds a Box, so it wears one of its own colour. Its least
    // width is about its height: a little use is a dot, as in the app.
    const pill = (color: string, length: string) => (
      <Box
        position="absolute"
        left={0}
        top={0.35}
        width={length}
        minWidth={0.9}
        height={0.3}
        padding={0}
        borderStyle="round"
        borderColor={color}
        backgroundColor={color}
      />
    )

    // The terminal draws whole cells, so its thin line is made of characters;
    // elsewhere a Box can be a fraction of a row high.
    const line = (p: Pace) =>
      e.surface === 'terminal' ? (
        <Box>
          {runs(p, width).map((run, i) => (
            <Text
              key={`r${i}`}
              color={run.cell === 'fill' ? COLOR[p.status] : run.cell === 'mark' ? 'text' : 'inactive'}
              dimColor={run.cell === 'track'}
            >
              {GLYPH[run.cell].repeat(run.length)}
            </Text>
          ))}
        </Box>
      ) : (
        <Box width={width} height={1}>
          {pill(track, '100%')}
          {p.used > 0 ? pill(p.status === 'under' ? fill : COLOR[p.status], `${Math.round(p.used)}%`) : null}
          {p.expected === null ? null : (
            <Box
              position="absolute"
              left={(p.expected / 100) * (width - 0.25)}
              top={0.1}
              width={0.25}
              height={0.8}
              backgroundColor="text"
            />
          )}
        </Box>
      )

    const meter = (label: string, p: Pace) => (
      <Box key={label} gap={1} alignItems="center">
        <Text color="subtle">{label}</Text>
        {line(p)}
        <Text color="subtle">{Math.round(p.used)}%</Text>
      </Box>
    )

    return (
      <Box flexDirection="row" width="100%" justifyContent="space-between" gap={2}>
        {fiveHour === null ? null : meter('5h', fiveHourPace(fiveHour, now))}
        {week === null ? null : meter('7d', weekPace(week, now))}
      </Box>
    )
  })
}
