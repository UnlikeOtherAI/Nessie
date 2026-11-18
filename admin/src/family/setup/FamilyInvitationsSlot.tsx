import { useTranslation } from 'react-i18next'

import { useOpenRoute } from '../../navigation/useOpenRoute'
import { FamilyButton, FamilyCard } from '../shell'

/** Where the Parents section keeps its people and their invitations. */
export const FAMILY_PARENTS_PEOPLE_PATH = '/family/parents/people'

/**
 * PLACEHOLDER for the Parents section's invitation forms. The Parents section
 * (`admin/src/family/parents`) owns inviting a parent, another grown-up or a
 * child and will provide those forms as components; the orchestrator replaces
 * this component's body with them. Until then it is one card that opens
 * Parents › People (`/family/parents/people`). Setup builds no invitation
 * form of its own.
 */
export const FamilyInvitationsSlot = () => {
  const { t } = useTranslation('family-setup')
  const openRoute = useOpenRoute()
  return (
    <FamilyCard className="fsetup-invitations" title={t('people.slotTitle')}>
      <p className="fsetup-note">{t('people.slotBody')}</p>
      <FamilyButton data-testid="family-setup-open-people" onClick={() => void openRoute(FAMILY_PARENTS_PEOPLE_PATH)}
        tone="quiet">
        {t('people.open')}
      </FamilyButton>
    </FamilyCard>
  )
}
