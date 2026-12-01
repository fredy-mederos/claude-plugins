// The weekly pace: pure functions, no engine. The register module feeds them
// the last reading of the seven_day window and the time, and draws the result.

import type { Reading } from '../types'

export const WEEK_MS = 7 * 24 * 60 * 60 * 1000
const DAY_MS = 24 * 60 * 60 * 1000

// Within this many points of the pace line counts as on pace.
const TOLERANCE = 2

export type Status = 'ahead' | 'behind' | 'onPace'

export type Pace = {
  /** Percent of the weekly limit used, 0-100. */
  used: number
  /** Percent of the week gone by: what using it evenly would have spent by now. */
  expected: number
  /** used - expected: over the pace when positive. */
  diff: number
  status: Status
  /** Percent left per day to finish the week right at 100. */
  perDay: number
  /** Milliseconds until the window resets. */
  msLeft: number
  /** True when the window has reset since the reading: used is 0 until a new one. */
  isStale: boolean
}

/** Reads a seven_day rate-limit window into a Reading, or null when it is not one. */
export function toReading(
  limits: readonly { kind: string; percentUsed: number; resetsAt?: string }[],
  now: number,
): Reading | null {
  const week = limits.find(l => l.kind === 'seven_day')
  if (week === undefined || week.resetsAt === undefined) return null
  const resetsAt = Date.parse(week.resetsAt)
  if (!Number.isFinite(resetsAt)) return null
  return { percentUsed: week.percentUsed, resetsAt, seenAt: now }
}

/** Where the week stands at `now`, from the last reading. */
export function pace(reading: Reading, now: number): Pace {
  let resetsAt = reading.resetsAt
  let used = reading.percentUsed
  const isStale = now >= resetsAt
  if (isStale) {
    // The window rolled over since the reading: a fresh week, nothing used yet.
    while (resetsAt <= now) resetsAt += WEEK_MS
    used = 0
  }

  const msLeft = resetsAt - now
  const elapsed = WEEK_MS - msLeft
  const expected = clamp((elapsed / WEEK_MS) * 100, 0, 100)
  const diff = used - expected
  const status: Status = diff > TOLERANCE ? 'ahead' : diff < -TOLERANCE ? 'behind' : 'onPace'
  const daysLeft = Math.max(msLeft / DAY_MS, 1 / 24)
  const perDay = Math.max(0, 100 - used) / daysLeft

  return { used: clamp(used, 0, 100), expected, diff, status, perDay, msLeft, isStale }
}

/** "5d 12h", "3h 20m", "45m". */
export function formatLeft(ms: number): string {
  const minutes = Math.max(0, Math.round(ms / 60000))
  const d = Math.floor(minutes / 1440)
  const h = Math.floor((minutes % 1440) / 60)
  const m = minutes % 60
  if (d > 0) return `${d}d ${h}h`
  if (h > 0) return `${h}h ${m}m`
  return `${m}m`
}

export type Cell = 'onPace' | 'over' | 'gap' | 'empty' | 'mark'

/**
 * The bar as `width` cells: filled up to the pace line in the "fine" colour,
 * filled past it in the "over" colour, the stretch you could still have spent
 * as a gap, the rest empty, and one cell marking where the pace line is now.
 */
export function cells(p: Pace, width: number): Cell[] {
  const usedAt = Math.round((p.used / 100) * width)
  const markAt = Math.min(width - 1, Math.floor((p.expected / 100) * width))
  const out: Cell[] = []
  for (let i = 0; i < width; i += 1) {
    if (i === markAt) out.push('mark')
    else if (i < usedAt) out.push(i < markAt ? 'onPace' : 'over')
    else out.push(i < markAt ? 'gap' : 'empty')
  }
  return out
}

/** Runs of equal cells, so the bar is drawn as a few Texts, not one per cell. */
export function runs(list: Cell[]): { cell: Cell; length: number }[] {
  const out: { cell: Cell; length: number }[] = []
  for (const cell of list) {
    const last = out[out.length - 1]
    if (last !== undefined && last.cell === cell) last.length += 1
    else out.push({ cell, length: 1 })
  }
  return out
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n))
}
