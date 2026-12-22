// The pace of a rate-limit window: pure functions, no engine. The register
// module feeds them the last readings and the time, and draws the result.

import type { Reading, Readings } from '../types'

const HOUR_MS = 60 * 60 * 1000
export const FIVE_HOURS_MS = 5 * HOUR_MS
export const WEEK_MS = 7 * 24 * HOUR_MS

// Within this many points of the pace mark counts as on pace.
const TOLERANCE = 2
// From this many points over it, it is far over.
const FAR = 10

/** 'under' covers being on pace: nothing to worry about. */
export type Status = 'under' | 'over' | 'farOver'

export type Pace = {
  /** Percent of the limit used, 0-100. */
  used: number
  /**
   * Percent of the window gone by: what using it evenly would have spent by
   * now. Null when no window is running, so there is no pace to compare with.
   */
  expected: number | null
  status: Status
}

type Limits = readonly { kind: string; percentUsed: number; resetsAt?: string }[]

function toReading(limits: Limits, kind: string, now: number): Reading | null {
  const limit = limits.find(l => l.kind === kind)
  if (limit === undefined || limit.resetsAt === undefined) return null
  const resetsAt = Date.parse(limit.resetsAt)
  if (!Number.isFinite(resetsAt)) return null
  return { percentUsed: limit.percentUsed, resetsAt, seenAt: now }
}

/** The last readings brought up to date; a window missing from `limits` keeps its last one. */
export function merge(last: Readings, limits: Limits, now: number): Readings {
  return {
    fiveHour: toReading(limits, 'five_hour', now) ?? last.fiveHour,
    week: toReading(limits, 'seven_day', now) ?? last.week,
  }
}

/** Where the week stands at `now`. Weeks follow each other, so a past reset means a fresh week. */
export function weekPace(reading: Reading, now: number): Pace {
  if (now < reading.resetsAt) return pace(reading.percentUsed, reading.resetsAt, WEEK_MS, now)
  let resetsAt = reading.resetsAt
  while (resetsAt <= now) resetsAt += WEEK_MS
  return pace(0, resetsAt, WEEK_MS, now)
}

/** Where the five hours stand at `now`. The next window only starts with the next message. */
export function fiveHourPace(reading: Reading, now: number): Pace {
  if (now >= reading.resetsAt) return { used: 0, expected: null, status: 'under' }
  return pace(reading.percentUsed, reading.resetsAt, FIVE_HOURS_MS, now)
}

function pace(percentUsed: number, resetsAt: number, length: number, now: number): Pace {
  const used = clamp(percentUsed)
  const expected = clamp((1 - (resetsAt - now) / length) * 100)
  const over = used - expected
  // With nothing left there is no pace to keep, even at the end of the window.
  const status: Status = over >= FAR || used >= 100 ? 'farOver' : over > TOLERANCE ? 'over' : 'under'
  return { used, expected, status }
}

export type Cell = 'fill' | 'track' | 'mark'

/** The bar as runs of equal cells, `width` in all, with one cell for the pace mark. */
export function runs(p: Pace, width: number): { cell: Cell; length: number }[] {
  // Anything used shows at least one cell.
  const usedAt = p.used > 0 ? Math.max(1, Math.round((p.used / 100) * width)) : 0
  const markAt = p.expected === null ? -1 : Math.min(width - 1, Math.floor((p.expected / 100) * width))
  const out: { cell: Cell; length: number }[] = []
  for (let i = 0; i < width; i += 1) {
    const cell: Cell = i === markAt ? 'mark' : i < usedAt ? 'fill' : 'track'
    const last = out[out.length - 1]
    if (last !== undefined && last.cell === cell) last.length += 1
    else out.push({ cell, length: 1 })
  }
  return out
}

function clamp(n: number): number {
  return Math.min(100, Math.max(0, n))
}
