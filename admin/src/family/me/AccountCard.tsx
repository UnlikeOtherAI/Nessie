import { useTranslation } from 'react-i18next'

import { TabBar } from '../../components/primitives/TabBar'
import { useTeamSelect } from '../../layouts/admin-shell/useTeamSelect'
import { teamKey } from '../../lib/teams'
import { useOpenRoute } from '../../navigation/useOpenRoute'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useLocalization } from '../../providers/LocalizationProvider'
import { FamilyButton, FamilyCard } from '../shell'
import { familiesOf } from './viewer'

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
 * Leaving, and the person's other families. Nessie Family shows only
 * families (docs/standards/team-hosts.md, "Two apps, one sign-in"), so with
 * one family there is nothing to choose and with several the choice is
 * "Your families"; a work team is never here. Sign out, as on Settings › Profile.
 */
export const AccountCard = () => {
  const { t } = useTranslation('family-me')
  const { me, logout } = useAuthSession()
  const navigate = useOpenRoute()
  const families = familiesOf(me)
  return (
    <FamilyCard className="fme-account-card" title={t('account.title')}>
      {families.length > 1 ? <YourFamilies families={families} /> : null}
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

const YourFamilies = ({ families }: { families: ReturnType<typeof familiesOf> }) => {
  const { t } = useTranslation('family-me')
  const active = families.find((family) => family.active) ?? null
  const { busyTeamKey, error, select } = useTeamSelect({ activeTeamId: active?.teamId ?? null, onDone: () => {} })
  return (
    <div className="fme-switch" role="group" aria-label={t('account.families')}>
      <p className="fme-note">{t('account.families')}</p>
      {families.map((family) => (
        <FamilyButton aria-current={family.active ? 'true' : undefined} disabled={family.active || busyTeamKey !== null}
          key={teamKey(family)} onClick={() => void select(family)} tone={family.active ? 'primary' : 'quiet'}>
          {family.label}
        </FamilyButton>
      ))}
      {error ? <p className="fme-note" role="alert">{error}</p> : null}
    </div>
  )
}
