/** The last reading of one rate-limit window. */
export type Reading = {
  /** Percent of the window's limit used, 0-100. */
  percentUsed: number
  /** When the window resets, ms since the epoch. */
  resetsAt: number
  /** When this reading was taken, ms since the epoch. */
  seenAt: number
}

/** The two windows of a subscription; null until one has been read. */
export type Readings = {
  fiveHour: Reading | null
  week: Reading | null
}

declare module 'claude-code' {
  interface PluginState {
    'week-pace': {
      readings: Readings
      /** The minute the bars were last redrawn for, so the pace marks move on their own. */
      tick: number
    }
  }
}
