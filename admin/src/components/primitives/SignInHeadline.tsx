import { useTranslation } from 'react-i18next'

// One choice per document, shared by login and the organisation chooser.
// Re-renders, appearance remounts and language changes must not reroll it.
// Copy and local adaptation notes: i18n/locales/*/sign-in-headlines.jsonc.
const headlineKey = String(Math.floor(Math.random() * 50) + 1).padStart(2, '0')

export const SignInHeadline = () => {
  const { t } = useTranslation('auth')
  return <>{t(`surface.headlines.${headlineKey}`)}</>
}
