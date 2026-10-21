import i18n from '../i18n/i18n'

/** Presentation only. A missing canonical name stays null in every identity DTO. */
export const userDisplayLabel = (name: string | null | undefined): string =>
  name ?? i18n.t('unknownUser', { ns: 'common' })
