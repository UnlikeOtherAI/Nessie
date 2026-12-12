import { useTranslation } from 'react-i18next'

import type { SetupFrameProps } from './FamilySetupPage'
import { FamilyInvitationsSlot } from './FamilyInvitationsSlot'
import { SetupStepFrame } from './SetupStepFrame'

/**
 * Add your family (mockups/e-onboarding.html, "Who's in the Carters?"), for
 * the parent who made the family. The invitations themselves are the Parents
 * section's; this step holds their slot (`FamilyInvitationsSlot`) and what a
 * parent should know about children's chats.
 */
export const AddFamilyStep = ({ frame }: { frame: SetupFrameProps }) => {
  const { t } = useTranslation('family-setup')
  return (
    <SetupStepFrame {...frame} lede={t('people.lede')} title={t('people.title')}>
      <FamilyInvitationsSlot />
      <p className="fsetup-note fsetup-private">{t('people.supervision')}</p>
    </SetupStepFrame>
  )
}
