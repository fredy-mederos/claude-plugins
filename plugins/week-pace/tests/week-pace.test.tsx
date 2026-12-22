import { expect, mock, test } from 'claude-code/testing'

import { FIVE_HOURS_MS, WEEK_MS, fiveHourPace, merge, runs, weekPace } from '../hooks/pace'

const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR
// Monday 30 Nov 2026, 20:00 UTC: when the week starts.
const WEEK_START = Date.UTC(2026, 10, 30, 20)
const RESET = WEEK_START + WEEK_MS
const NONE = { fiveHour: null, week: null }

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

function limits(fiveHour: number, week: number, fiveHourReset: number) {
  return [
    { kind: 'five_hour', percentUsed: fiveHour, resetsAt: new Date(fiveHourReset).toISOString() },
    { kind: 'seven_day', percentUsed: week, resetsAt: new Date(RESET).toISOString() },
  ]
}

function week(percentUsed: number, now: number) {
  return weekPace({ percentUsed, resetsAt: RESET, seenAt: now }, now)
}

test('the mark is how much of the window has gone by', async () => {
  const now = WEEK_START + 3.5 * DAY
  expect(week(30, now).expected).toBe(50)
  const fiveHour = { percentUsed: 30, resetsAt: now + 4 * HOUR, seenAt: now }
  expect(Math.round(fiveHourPace(fiveHour, now).expected ?? -1)).toBe(20)
})

test('the status says how far over the mark the use is', async () => {
  const now = WEEK_START + 3.5 * DAY
  expect(week(0, now).status).toBe('under')
  expect(week(52, now).status).toBe('under')
  expect(week(55, now).status).toBe('over')
  expect(week(60, now).status).toBe('farOver')
  expect(week(130, now).used).toBe(100)
  expect(week(100, RESET - HOUR).status).toBe('farOver')
})

test('after a reset the week starts over, and the five hours wait for a message', async () => {
  const now = RESET + DAY
  const reading = { percentUsed: 90, resetsAt: RESET, seenAt: RESET - HOUR }
  expect(weekPace(reading, now).used).toBe(0)
  expect(Math.round(weekPace(reading, now).expected ?? -1)).toBe(14)
  expect(fiveHourPace(reading, now)).toEqual({ used: 0, expected: null, status: 'under' })
})

test('the bar is always as wide as asked, with one mark while a window runs', async () => {
  const now = WEEK_START + 3.5 * DAY
  expect(runs(week(80, now), 10)).toEqual([
    { cell: 'fill', length: 5 },
    { cell: 'mark', length: 1 },
    { cell: 'fill', length: 2 },
    { cell: 'track', length: 2 },
  ])
  expect(runs(week(1, WEEK_START + 6.99 * DAY), 10)).toEqual([
    { cell: 'fill', length: 1 },
    { cell: 'track', length: 8 },
    { cell: 'mark', length: 1 },
  ])
  expect(runs({ used: 0, expected: null, status: 'under' }, 10)).toEqual([{ cell: 'track', length: 10 }])
  expect(runs({ used: 100, expected: 100, status: 'under' }, 10)).toEqual([
    { cell: 'fill', length: 9 },
    { cell: 'mark', length: 1 },
  ])
})

test('a window missing from the limits keeps its last reading', async () => {
  const first = merge(NONE, limits(10, 30, WEEK_START + FIVE_HOURS_MS), 5)
  expect(first.week).toEqual({ percentUsed: 30, resetsAt: RESET, seenAt: 5 })
  const second = merge(first, [{ kind: 'five_hour', percentUsed: 12, resetsAt: new Date(RESET).toISOString() }], 6)
  expect(second.fiveHour?.percentUsed).toBe(12)
  expect(second.week).toEqual(first.week)
  expect(merge(NONE, [{ kind: 'seven_day', percentUsed: 0 }], 5)).toEqual(NONE)
})

test('the band shows both windows after a measurement, on terminal and desktop', async ($, on) => {
  const now = WEEK_START + 36 * HOUR
  mock.clock(on, { now })
  mock.store(on)
  on('session.usage', () => ({ value: { startedAt: 0, context: { window: 200000 }, rateLimits: [] } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.measure', (_, e) => ({ changed: e.changed }))

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  for (const surface of ['terminal', 'desktop'] as const) {
    const empty = await $.ui.mount({ ...BAND, surface })
    expect(await empty.find({ type: 'Text', text: /%/ })).toBe(undefined)
    await empty.unmount()
  }

  await $.session.measure({
    context: {},
    rateLimits: limits(42, 30, now + 2 * HOUR),
    changed: ['rateLimits'],
  } as never)

  for (const surface of ['terminal', 'desktop'] as const) {
    for (const bodyColumns of [40, 60, 120]) {
      const ui = await $.ui.mount({ ...BAND, props: { ...BAND.props, bodyColumns }, surface })
      for (const text of ['5h', '42%', '7d', '30%']) {
        expect((await ui.find({ type: 'Text', text: new RegExp(`^${text}$`) }))?.text).toBe(text)
      }
      await ui.unmount()
    }
  }
})

test('a new session shows the week stored by 0.2.0 before any turn', async ($, on) => {
  mock.clock(on, { now: WEEK_START + 3.5 * DAY })
  mock.store(on, { 'reading-1': { percentUsed: 20, resetsAt: RESET, seenAt: WEEK_START + DAY } })
  on('session.usage', () => ({ value: { startedAt: 0, context: { window: 200000 }, rateLimits: [] } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /%/ }))?.text).toBe('20%')
  expect(await ui.find({ type: 'Text', text: /5h/ })).toBe(undefined)
  await ui.unmount()
})
