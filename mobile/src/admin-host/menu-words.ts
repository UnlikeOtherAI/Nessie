import type { AdminMenuWords } from '../../../admin/src/pages/admin/native-admin/host/contract'
import type { NativeLocale } from '../i18n/native'

/** The web app's own words. Each file is read when its language is first drawn. */
const WORDS: Record<NativeLocale, () => AdminMenuWords> = {
  'en-GB': () => require('../../../admin/src/i18n/locales/en-GB/shell.json') as AdminMenuWords,
  'en-US': () => require('../../../admin/src/i18n/locales/en-US/shell.json') as AdminMenuWords,
  cs: () => require('../../../admin/src/i18n/locales/cs/shell.json') as AdminMenuWords,
  de: () => require('../../../admin/src/i18n/locales/de/shell.json') as AdminMenuWords,
  es: () => require('../../../admin/src/i18n/locales/es/shell.json') as AdminMenuWords,
  fr: () => require('../../../admin/src/i18n/locales/fr/shell.json') as AdminMenuWords,
  it: () => require('../../../admin/src/i18n/locales/it/shell.json') as AdminMenuWords,
}

export const menuWords = (locale: NativeLocale): AdminMenuWords => WORDS[locale]()
