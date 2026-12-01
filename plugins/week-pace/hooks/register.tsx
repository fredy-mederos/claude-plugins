import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Reading } from '../types'
import { cells, formatLeft, pace, runs, toReading } from './pace'
import type { Cell, Pace } from './pace'

// week-pace: a row above the prompt with the weekly limit as a bar.
//
//   [████████┃░░░░            ] 32% de la semana · ritmo 24% · +8 por encima · ~13%/día · reinicia en 4d 6h
//
// The bar is the whole week's limit. Its fill is what you've used; the ┃ is
// where you'd be if you spent it evenly over the week (how much of the week
// has gone by). Fill past the ┃ is red: you are ahead of the pace. Room before
// it is what you could still have spent by now.
//
// Data: session.measure hands the seven_day rate-limit window after each
// turn (percent used, when it resets). The last reading lives in $.store so
// a new session shows it at once, and a one-minute timer moves the pace line
// between turns. Off a subscription there is no window and nothing is drawn.

type $ = EngineInterface

// Change the key when Reading changes shape: stored values outlive reloads.
const STORE_KEY = 'reading-1'
const MINUTE = 60_000

const reading = atom({ plugin: 'week-pace', key: 'reading' } as const, null)
const tick = atom({ plugin: 'week-pace', key: 'tick' } as const, 0)

const GLYPH: Record<Cell, string> = { onPace: '█', over: '█', gap: '░', empty: '░', mark: '┃' }
const COLOR: Record<Cell, 'success' | 'error' | 'inactive' | 'text'> = {
  onPace: 'success',
  over: 'error',
  gap: 'success',
  empty: 'inactive',
  mark: 'text',
}

async function remember($: $, next: Reading): Promise<void> {
  await update($, reading, () => next)
  await $.store.set(STORE_KEY, next)
}

function isReading(v: unknown): v is Reading {
  if (v === null || typeof v !== 'object') return false
  const r = v as Record<string, unknown>
  return typeof r.percentUsed === 'number' && typeof r.resetsAt === 'number' && typeof r.seenAt === 'number'
}

function statusText(p: Pace): { text: string; color: 'success' | 'warning' | 'error' | 'subtle' } {
  const points = Math.round(Math.abs(p.diff))
  if (p.status === 'ahead') return { text: `+${points} por encima`, color: points >= 10 ? 'error' : 'warning' }
  if (p.status === 'behind') return { text: `${points} por debajo`, color: 'success' }
  return { text: 'al ritmo', color: 'subtle' }
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const now = await $.clock.now()
    const stored = await $.store.get(STORE_KEY)
    const fresh = toReading((await $.session.usage()).rateLimits, now)
    if (fresh !== null) await remember($, fresh)
    else if (isReading(stored)) await update($, reading, () => stored)

    // The pace line moves with the clock, not only when a turn ends.
    $.clock.every(MINUTE, () => {
      void update($, tick, n => n + 1)
    })
    return next(e)
  })

  on('session.measure', async ($, e, next) => {
    if (e.changed.includes('rateLimits')) {
      const fresh = toReading(e.rateLimits, await $.clock.now())
      if (fresh !== null) await remember($, fresh)
    }
    return next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const last = await read($, reading)
    await read($, tick)
    if (last === null || e.props.hasSurvey) return next(e)

    const p = pace(last, await $.clock.now())
    const columns = e.props.bodyColumns
    const width = columns >= 110 ? 30 : columns >= 80 ? 20 : 12
    const status = statusText(p)
    const { Box, Text } = $.ui.resolve(e)

    return (
      <Box flexDirection="row">
        <Text color="subtle">Semana </Text>
        {runs(cells(p, width)).map((run, i) => (
          <Text key={`b${i}`} color={COLOR[run.cell]} dimColor={run.cell === 'gap'} bold={run.cell === 'mark'}>
            {GLYPH[run.cell].repeat(run.length)}
          </Text>
        ))}
        <Text bold> {Math.round(p.used)}%</Text>
        <Text color="subtle"> · ritmo {Math.round(p.expected)}% · </Text>
        <Text color={status.color}>{status.text}</Text>
        {columns >= 80 ? <Text color="subtle"> · ~{Math.round(p.perDay)}%/día</Text> : null}
        {columns >= 100 ? <Text color="subtle"> · reinicia en {formatLeft(p.msLeft)}</Text> : null}
      </Box>
    )
  })
}
