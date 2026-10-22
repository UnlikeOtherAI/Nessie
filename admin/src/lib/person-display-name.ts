import i18n from '../i18n/i18n'

/** A label for an authoritative profile with no name, without inventing profile data. */
export const personDisplayName = (person: {
  displayName?: string | null
  email?: string | null
}): string => person.displayName || person.email || i18n.t('common:recipientCategory.person')
