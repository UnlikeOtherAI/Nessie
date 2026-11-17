import { useTranslation } from 'react-i18next'

import { FAMILY_SIGN_IN_HEADLINES } from '../../lib/sign-in-brand'

// One choice per document, as on the work sign-in screen: re-renders and a
// language change must not reroll it.
const headlineKey = String(Math.floor(Math.random() * FAMILY_SIGN_IN_HEADLINES) + 1).padStart(2, '0')

/**
 * The family address's welcome line. Its catalogue is loaded when this screen
 * first needs it, so the line holds its place until then instead of
 * suspending the whole doorway.
 */
export const FamilySignInHeadline = () => {
  const { t, ready } = useTranslation('family-sign-in', { useSuspense: false })
  return <>{ready ? t(`headlines.${headlineKey}`) : ' '}</>
}
