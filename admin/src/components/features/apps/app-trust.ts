import type { AppSummaryRecord, AppTrustState } from '@nessie/schemas'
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

/**
 * Where the app comes from, as far as what a person reads. A built-in row is
 * one of Nessie's own connectors listing someone else's service (Gmail,
 * Slack), so "Made by Nessie" would claim Nessie made Gmail. The trust state
 * stays `made`; only the words change, here and nowhere else.
 */
export type AppTrustOrigin = 'builtIn' | 'catalogue' | 'nessieConnector'

/**
 * A store row's origin, from structural facts only: a built-in's
 * `distribution`, and Nessie's manifest naming a vendor connector it reviewed
 * (`nessieApp`). That review checked the vendor's own listing and sign-in, not
 * a live account, so its chip says so rather than the tested-version sentence.
 */
export const appTrustOrigin = (app: Pick<AppSummaryRecord, 'distribution' | 'nessieApp'>): AppTrustOrigin =>
  app.distribution === 'builtin' ? 'builtIn' : app.nessieApp === 'connector' ? 'nessieConnector' : 'catalogue'

/** The built-in connector's words, shared by the trust chip and the card's cube badge. */
export const builtInAppText = (): { label: string; description: string } => ({
  label: appText('trust.builtIn'),
  description: appText('trust.builtInHelp'),
})

export const appTrustBadge = (state: AppTrustState, origin: AppTrustOrigin = 'catalogue'): AppTrustBadgeModel => ({
  ...BADGES[state],
  ...(state === 'made' && origin === 'builtIn' ? builtInAppText() : {
    label: appText(`trust.${state}`),
    description: state === 'reviewed' && origin === 'nessieConnector'
      ? appText('trust.reviewedListingHelp')
      : appText(`trust.${state}Help`),
  }),
})

/**
 * A card carries a chip only when it is news. "Not reviewed" is what almost
 * every registry app is, so printing it on each card would be noise on the
 * surface where noise costs most; the detail page, where the decision to
 * connect is made, always says it.
 */
export const showsTrustBadgeOnCard = (state: AppTrustState): boolean => state !== 'notReviewed'
