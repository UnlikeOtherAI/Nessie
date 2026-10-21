import type { SiteAgentClick } from './control-gestures.js'

/** Closed operations dispatched only against references from the current live page observation. */
export type SiteAgentCommand =
  | { kind: 'inspect'; limit?: number }
  | ({ kind: 'click'; ref: string } & SiteAgentClick)
  | { kind: 'fill'; fields: { ref: string; value: string }[] }

export type SiteAgentResult = {
  status: 'observed' | 'dispatched' | 'failed' | 'outcome_unknown' | 'unsupported'
  value?: unknown
  error?: string
}

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
