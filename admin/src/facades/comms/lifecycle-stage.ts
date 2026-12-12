import { seedHash } from '../../lib/seed-hash'

/**
 * A lifecycle stage's colour (docs/plans/2026-09-28-comms/inbox.md §2): one
 * tone per CRM stage key, the same on an Inbox row's stage pill and on the
 * Clients menu's stage rows, under Inbox and Contacts alike. The stages the
 * standard CRM templates share keep the colour their meaning carries; any
 * other key — a team's own stage — takes a stable tone by hash, so stages
 * read apart from each other as Respond.io's do. The key decides, never a
 * translated label. Each tone is a pair of theme tokens (`styles.css`,
 * `[data-stage-tone]`).
 */

export const LIFECYCLE_STAGE_TONES = ['info', 'success', 'warning', 'violet', 'neutral'] as const
export type LifecycleStageTone = (typeof LIFECYCLE_STAGE_TONES)[number]

const KNOWN = new Map<string, LifecycleStageTone>([
  ['lead', 'info'],
  ['prospect', 'info'],
  ['active', 'warning'],
  ['customer', 'success'],
  ['partner', 'violet'],
  ['former', 'neutral'],
  ['other', 'neutral'],
])

/** A team's own stage is never grey: grey says the stage is over. */
const HASHED: readonly LifecycleStageTone[] = ['info', 'success', 'warning', 'violet']

export const lifecycleStageTone = (key: string): LifecycleStageTone =>
  KNOWN.get(key.toLowerCase()) ?? HASHED[seedHash(key) % HASHED.length]!
