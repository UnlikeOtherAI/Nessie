import type { NessieRecruitAccess } from '@nessie/schemas'
import type { TFunction } from 'i18next'

/**
 * What a helper may do, in the family's words: the access a recruit's job
 * needs (docs/standards/nessie-recruits.md → "Access"). One case per access,
 * so every key is a literal the translation lint checks.
 */
export const helperAccessLabel = (access: NessieRecruitAccess, t: TFunction<'family-helpers'>): string => {
  switch (access) {
    case 'lists': return t('access.lists')
    case 'calendar_read': return t('access.calendarRead')
    case 'calendar_write': return t('access.calendarWrite')
    case 'browser': return t('access.browser')
    case 'email_read': return t('access.emailRead')
  }
}
