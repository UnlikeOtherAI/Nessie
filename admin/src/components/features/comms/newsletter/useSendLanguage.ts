import { useTranslation } from 'react-i18next'
import { UiLanguageSchema, type UiLanguage } from '@nessie/schemas'

/**
 * The language a send's footer is written in: the sender's own, which is the
 * one the admin is showing them now. It goes with every send, schedule and
 * test (docs/standards/newsletter.md → "The email").
 */
export const useSendLanguage = (): UiLanguage => {
  const { i18n } = useTranslation()
  const language = UiLanguageSchema.safeParse(i18n.language)
  return language.success ? language.data : 'en-GB'
}
