import type { NessieRecruitKey, NessieRecruitSummary } from '@nessie/schemas'
import type { TFunction } from 'i18next'

import type { FamilyHelperName } from '../shell'

/** The recruits a family is offered: every key but the work recruit's. */
export type FamilyRecruitKey = Exclude<NessieRecruitKey, 'sales-director'>

export const isFamilyRecruitKey = (key: NessieRecruitKey): key is FamilyRecruitKey => key !== 'sales-director'

/** A helper's portrait in `public/family/helpers/`: every family recruit has one. */
export const helperPortraitOf = (key: FamilyRecruitKey): FamilyHelperName => key

/**
 * A helper's job and what it does, in the family's words. One case per key, so
 * every key is a literal the translation lint checks.
 */
export const helperCopy = (key: FamilyRecruitKey, t: TFunction<'family-helpers'>) => {
  switch (key) {
    case 'digit': return { about: t('helper.digit.about'), job: t('helper.digit.job') }
    case 'lingo': return { about: t('helper.lingo.about'), job: t('helper.lingo.job') }
    case 'atom': return { about: t('helper.atom.about'), job: t('helper.atom.job') }
    case 'sage': return { about: t('helper.sage.about'), job: t('helper.sage.job') }
    case 'coach': return { about: t('helper.coach.about'), job: t('helper.coach.job') }
    case 'basil': return { about: t('helper.basil.about'), job: t('helper.basil.job') }
    case 'tick': return { about: t('helper.tick.about'), job: t('helper.tick.job') }
    case 'clip': return { about: t('helper.clip.about'), job: t('helper.clip.job') }
  }
}

/** Who a helper is meant for, as its card's chip says it: the age when it names one. */
export const helperAudienceLabel = (
  recruit: Pick<NessieRecruitSummary, 'minimumAge' | 'offeredTo'>,
  t: TFunction<'family-helpers'>,
): string => {
  if (recruit.minimumAge !== null) return t('store.fromAge', { age: recruit.minimumAge })
  switch (recruit.offeredTo) {
    case 'adults': return t('store.forAdults')
    case 'supervised': return t('store.forChildren')
    case 'everyone': return t('store.forEveryone')
  }
}
