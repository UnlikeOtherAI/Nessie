import type { AppTrustLevel, CatalogClassification } from '@nessie/schemas'
import type { PillTone } from '../../primitives/Pill'
import { appText } from '../../../i18n/apps'

/**
 * How much the instance vouches for an app, said in one chip.
 *
 * The chip is the same size and wording on the card and in the detail hero, so
 * clicking through never changes the story a person was told about who
 * published this thing.
 */

/**
 * Icon identity, not an icon: this module stays free of React and of the icon
 * library so the trust mapping can be asserted directly. `AppTrustBadge` owns
 * the glyph each id resolves to.
 */
export type AppTrustIconId = 'shield' | 'verified' | 'publisher' | 'community' | 'unknown' | 'blocked'

export type AppTrustBadgeModel = {
  iconId: AppTrustIconId
  label: string
  /** What the chip means, as a `title`, because the label alone is a word. */
  description: string
  /** The shared `Pill`'s tone — the one colour decision, asked for by name. */
  tone: PillTone
}

const TRUST_BADGES: Record<AppTrustLevel, AppTrustBadgeModel> = {
  nessie: {
    iconId: 'shield',
    get label() { return appText('trust.nessie') },
    get description() { return appText('trust.nessieHelp') },
    tone: 'accent',
  },
  verified: {
    iconId: 'publisher',
    get label() { return appText('trust.verified') },
    get description() { return appText('trust.verifiedHelp') },
    tone: 'info',
  },
  community: {
    iconId: 'community',
    get label() { return appText('trust.community') },
    get description() { return appText('trust.communityHelp') },
    tone: 'warning',
  },
  unknown: {
    iconId: 'unknown',
    get label() { return appText('trust.unknown') },
    get description() { return appText('trust.unknownHelp') },
    tone: 'muted',
  },
  blocked: {
    iconId: 'blocked',
    get label() { return appText('trust.blocked') },
    get description() { return appText('trust.blockedHelp') },
    tone: 'danger',
  },
}

export const appTrustBadge = (trustLevel: AppTrustLevel): AppTrustBadgeModel =>
  TRUST_BADGES[trustLevel]

export const appClassificationBadge = (trustLevel: AppTrustLevel,
  classification?: CatalogClassification): AppTrustBadgeModel => {
  if (trustLevel === 'blocked' || !classification) return appTrustBadge(trustLevel)
  return {
    iconId: classification === 'nessie_made' || classification === 'nessie_approved' ? 'shield'
      : classification === 'checked' ? 'verified' : 'unknown',
    label: appText(`curation.classification.${classification}`),
    description: appText(`curation.badgeHelp.${classification}`),
    tone: classification === 'checked' ? 'success' : classification === 'public_unverified' ? 'muted' : 'accent',
  }
}

/**
 * A card carries at most two chips before it stops reading as a shelf item, so
 * the card spends one of them only on provenance a person can act on. "Unknown"
 * is the default for anything added by address — printing it on every custom
 * app would be noise on the surface where the noise costs most. The detail hero
 * still states it, because that is where the decision to connect is made.
 */
export const showsTrustBadgeOnCard = (trustLevel: AppTrustLevel, classification?: CatalogClassification): boolean =>
  Boolean(classification) || trustLevel !== 'unknown'
