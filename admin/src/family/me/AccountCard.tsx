import { useTranslation } from 'react-i18next'

import { TabBar } from '../../components/primitives/TabBar'
import { TeamSwitcher } from '../../layouts/admin-shell/TeamSwitcher'
import { useOpenRoute } from '../../navigation/useOpenRoute'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useLocalization } from '../../providers/LocalizationProvider'
import { FamilyButton, FamilyCard } from '../shell'
import { belongsToWorkTeam } from './viewer'

/** The two languages the family interface speaks, each named in itself. */
const FAMILY_LANGUAGES = [
  { value: 'en-GB', label: 'English' },
  { value: 'cs', label: 'Čeština' },
] as const

type FamilyLanguage = (typeof FAMILY_LANGUAGES)[number]['value']

/**
 * The person's language, through the one language switch every interface uses
 * (`useLocalization`, saved to their account). A language the family does not
 * speak reads as English, which is what the family pages fall back to.
 */
export const LanguageCard = () => {
  const { t } = useTranslation('family-me')
  const { language, setLanguage } = useLocalization()
  const value: FamilyLanguage = language === 'cs' ? 'cs' : 'en-GB'
  return (
    <FamilyCard className="fme-language" title={t('language.title')}>
      <TabBar
        ariaLabel={t('language.title')}
        fullWidth
        items={FAMILY_LANGUAGES.map(({ label, value: item }) => ({ label, value: item }))}
        onChange={(next) => setLanguage(next)}
        role="radiogroup"
        value={value}
      />
    </FamilyCard>
  )
}

/**
 * Leaving: the existing team switch for a person who also belongs to a work
 * team, and Sign out, as on Settings › Profile.
 */
export const AccountCard = () => {
  const { t } = useTranslation('family-me')
  const { me, logout } = useAuthSession()
  const navigate = useOpenRoute()
  return (
    <FamilyCard className="fme-account-card" title={t('account.title')}>
      {belongsToWorkTeam(me) ? (
        <div className="fme-switch">
          <p className="fme-note">{t('account.switchHint')}</p>
          <TeamSwitcher variant="mobile-header" />
        </div>
      ) : null}
      <div className="fme-actions">
        <FamilyButton
          onClick={() => void logout().then((outcome) => navigate(outcome === 'switched' ? '/' : '/login', { replace: true }))}
          tone="quiet"
        >
          {t('account.signOut')}
        </FamilyButton>
      </div>
    </FamilyCard>
  )
}
