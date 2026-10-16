import type { AppSummaryRecord } from '@nessie/schemas'
import type { PillTone } from '../../primitives/Pill'
import { appText } from '../../../i18n/apps'

/**
 * How far Nessie vouches for an app, said in one chip with one of four words.
 *
 * Three vocabularies used to reach a person here — the record's trust level,
 * the Nessie catalogue's approval and authorship flags, and the curators'
 * classification — and an imported app could carry two chips and a sentence
 * repeating them. They answer one question before connecting: has Nessie
 * checked this? So they fold into one state, decided here and nowhere else.
 */
export type AppTrustState = 'reviewed' | 'made' | 'notReviewed' | 'blocked'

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

type TrustFacts = Pick<AppSummaryRecord, 'appSource' | 'classification' | 'madeByNessie' | 'nessieApproved'
  | 'trustLevel'>

/**
 * Blocked wins; then a current Nessie review (the catalogue's approval, a
 * curator's endorsement or a passed content check); then Nessie authorship.
 * A curator's classification replaces the legacy trust level it was written
 * over, so an old "verified" row never reads as reviewed. A Nessie catalogue
 * app says the same with its own approval and authorship flags instead.
 */
export const appTrustState = (app: TrustFacts): AppTrustState => {
  if (app.trustLevel === 'blocked') return 'blocked'
  const classification = app.appSource === 'nessie_catalog' ? undefined : app.classification
  if (app.nessieApproved || classification === 'nessie_approved' || classification === 'checked') return 'reviewed'
  if (app.madeByNessie || classification === 'nessie_made' || (!classification && app.trustLevel === 'nessie')) {
    return 'made'
  }
  return 'notReviewed'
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
