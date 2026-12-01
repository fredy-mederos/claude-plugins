import { expect, mock, test } from 'claude-code/testing'

import { WEEK_MS, cells, formatLeft, pace, runs, toReading } from '../hooks/pace'

const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR
// Sunday 30 Nov 2026, 20:00 UTC: when the week starts.
const WEEK_START = Date.UTC(2026, 10, 30, 20)
const RESET = WEEK_START + WEEK_MS

const BAND = {
  plugin: 'week-pace',
  component: 'AbovePrompt',
  props: {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: false,
    maxRows: 4,
    bodyColumns: 120,
    scroll: { offset: 0, bodyRows: 4 },
    view: {},
  },
} as const

function limits(percentUsed: number) {
  return [
    { kind: 'five_hour', percentUsed: 50, resetsAt: new Date(WEEK_START + 3 * HOUR).toISOString() },
    { kind: 'seven_day', percentUsed, resetsAt: new Date(RESET).toISOString() },
  ]
}

test('the pace line is how much of the week has gone by', async () => {
  // Tuesday 08:00 UTC: 1.5 days of 7 have gone by.
  const now = WEEK_START + 36 * HOUR
  const p = pace({ percentUsed: 30, resetsAt: RESET, seenAt: now }, now)
  expect(Math.round(p.expected * 10) / 10).toBe(21.4)
  expect(p.status).toBe('ahead')
  expect(Math.round(p.diff)).toBe(9)
  // 70% left over 5.5 days.
  expect(Math.round(p.perDay * 10) / 10).toBe(12.7)
  expect(formatLeft(p.msLeft)).toBe('5d 12h')
})

test('under the line is behind, near it is on pace', async () => {
  const now = WEEK_START + 3.5 * DAY
  expect(pace({ percentUsed: 30, resetsAt: RESET, seenAt: now }, now).status).toBe('behind')
  expect(pace({ percentUsed: 51, resetsAt: RESET, seenAt: now }, now).status).toBe('onPace')
})

test('a reading from before the reset counts as a fresh week', async () => {
  const now = RESET + 2 * HOUR
  const p = pace({ percentUsed: 90, resetsAt: RESET, seenAt: RESET - HOUR }, now)
  expect(p.isStale).toBe(true)
  expect(p.used).toBe(0)
  expect(formatLeft(p.msLeft)).toBe('6d 22h')
})

test('the bar marks the pace line and colours what is past it', async () => {
  const now = WEEK_START + 3.5 * DAY
  const p = pace({ percentUsed: 80, resetsAt: RESET, seenAt: now }, now)
  const bar = runs(cells(p, 10))
  expect(bar).toEqual([
    { cell: 'onPace', length: 5 },
    { cell: 'mark', length: 1 },
    { cell: 'over', length: 2 },
    { cell: 'empty', length: 2 },
  ])
})

test('only the seven_day window is read', async () => {
  expect(toReading([{ kind: 'five_hour', percentUsed: 10, resetsAt: '2026-12-01T00:00:00Z' }], 0)).toBe(null)
  expect(toReading(limits(30), 5)).toEqual({ percentUsed: 30, resetsAt: RESET, seenAt: 5 })
})

test('the band shows the week after a measurement, on terminal and desktop', async ($, on) => {
  mock.clock(on, { now: WEEK_START + 36 * HOUR })
  mock.store(on)
  on('session.usage', () => ({ value: { startedAt: 0, context: {}, rateLimits: [] } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.measure', (_, e) => ({ changed: e.changed }))

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  for (const surface of ['terminal', 'desktop'] as const) {
    const empty = await $.ui.mount({ ...BAND, surface })
    expect(await empty.find({ type: 'Text', text: /Semana/ })).toBe(undefined)
    await empty.unmount()
  }

  await $.session.measure({ context: {}, rateLimits: limits(30), changed: ['rateLimits'] } as never)

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...BAND, surface })
    expect((await ui.find({ type: 'Text', text: /%$/ }))?.text).toBe(' 30%')
    expect((await ui.find({ type: 'Text', text: /ritmo/ }))?.text).toBe(' · ritmo 21% · ')
    expect((await ui.find({ type: 'Text', text: /encima/ }))?.text).toBe('+9 por encima')
    expect((await ui.find({ type: 'Text', text: /día/ }))?.text).toBe(' · ~13%/día')
    expect((await ui.find({ type: 'Text', text: /reinicia/ }))?.text).toBe(' · reinicia en 5d 12h')
    await ui.unmount()
  }
})

test('a new session shows the last stored reading before any turn', async ($, on) => {
  mock.clock(on, { now: WEEK_START + 3.5 * DAY })
  mock.store(on, { 'reading-1': { percentUsed: 20, resetsAt: RESET, seenAt: WEEK_START + DAY } })
  on('session.usage', () => ({ value: { startedAt: 0, context: {}, rateLimits: [] } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /debajo/ }))?.text).toBe('30 por debajo')
  await ui.unmount()
})
