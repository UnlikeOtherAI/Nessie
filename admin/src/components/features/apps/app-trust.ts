import type { AppTrustState } from '@nessie/schemas'
import type { PillTone } from '../../primitives/Pill'
import { appText } from '../../../i18n/apps'

/**
 * The one trust decision lives in `@nessie/schemas` so the Apps page, the
 * conversational connection card and the agent's app search agree. This file
 * owns only how each state is drawn.
 */
export { appTrustState, type AppTrustState } from '@nessie/schemas'

/**
 * Icon identity, not an icon: this module stays free of React and of the icon
 * library so the trust mapping can be asserted directly. `AppTrustBadge` owns
 * the glyph each id resolves to.
 */
export type AppTrustIconId = 'verified' | 'shield' | 'unknown' | 'blocked'

export type AppTrustBadgeModel = {
  state: AppTrustState
  iconId: AppTrustIconId
  label: string
  /** What the chip means, as a sentence, because the label alone is a word. */
  description: string
  /** The shared `Pill`'s tone — the one colour decision, asked for by name. */
  tone: PillTone
}

const BADGES: Record<AppTrustState, Omit<AppTrustBadgeModel, 'label' | 'description'>> = {
  reviewed: { state: 'reviewed', iconId: 'verified', tone: 'success' },
  made: { state: 'made', iconId: 'shield', tone: 'accent' },
  notReviewed: { state: 'notReviewed', iconId: 'unknown', tone: 'muted' },
  blocked: { state: 'blocked', iconId: 'blocked', tone: 'danger' },
}

export const appTrustBadge = (state: AppTrustState): AppTrustBadgeModel => ({
  ...BADGES[state],
  label: appText(`trust.${state}`),
  description: appText(`trust.${state}Help`),
})

/**
 * A card carries a chip only when it is news. "Not reviewed" is what almost
 * every registry app is, so printing it on each card would be noise on the
 * surface where noise costs most; the detail page, where the decision to
 * connect is made, always says it.
 */
export const showsTrustBadgeOnCard = (state: AppTrustState): boolean => state !== 'notReviewed'
