/** The last reading of the seven_day rate-limit window. */
export type Reading = {
  /** Percent of the weekly limit used, 0-100. */
  percentUsed: number
  /** When the window resets, ms since the epoch. */
  resetsAt: number
  /** When this reading was taken, ms since the epoch. */
  seenAt: number
}

declare module 'claude-code' {
  interface PluginState {
    'week-pace': {
      reading: Reading | null
      /** The minute the bar was last redrawn for, so the pace line moves on its own. */
      tick: number
    }
  }
}
