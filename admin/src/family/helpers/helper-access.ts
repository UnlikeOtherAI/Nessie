import type { NessieRecruitAccess } from '@nessie/schemas'
import type { TFunction } from 'i18next'

/**
 * What a helper may do, in the family's words: the access a recruit's job
 * needs (docs/standards/nessie-recruits.md → "Access"). One case per access,
 * so every key is a literal the translation lint checks.
 */
/**
 * Whether an access starts allowed when a helper is added, on the shelf and in
 * Setup alike: everything the person may allow, except using the web, which a
 * parent switches on later on the helper's card. Whether a helper with the web
 * may press a shop's own order button is a decision still open
 * (docs/plans/2026-11-17-family-teams/build.md → "Needs a person's decision").
 */
export const accessStartsAllowed = (offer: { access: string; canGrant: boolean }): boolean =>
  offer.canGrant && offer.access !== 'browser'

export const helperAccessLabel = (access: NessieRecruitAccess, t: TFunction<'family-helpers'>): string => {
  switch (access) {
    case 'lists': return t('access.lists')
    case 'calendar_read': return t('access.calendarRead')
    case 'calendar_write': return t('access.calendarWrite')
    case 'browser': return t('access.browser')
    case 'email_read': return t('access.emailRead')
    case 'email_subscribers': return t('access.emailSubscribers')
  }
}
