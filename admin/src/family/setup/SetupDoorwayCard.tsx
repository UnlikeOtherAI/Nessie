import { useTranslation } from 'react-i18next'

import { FAMILY_SETUP_PATH } from '../../lib/family-sign-up'
import { useOpenRoute } from '../../navigation/useOpenRoute'
import { FamilyButton, FamilyCard } from '../shell'
import { useSetupProgress } from './useSetupProgress'
import './family-setup.css'

/**
 * Setup's doorway on Me: "Finish setting up" while a step is still waiting,
 * "Go through setup again" once every step is passed. It opens the setup root,
 * which goes to the person's next step.
 */
export const SetupDoorwayCard = () => {
  const { t } = useTranslation('family-setup')
  const progress = useSetupProgress()
  const openRoute = useOpenRoute()
  if (progress.isPending || progress.isError) return null
  return (
    <FamilyCard className="fsetup-doorway" title={t('me.title')}>
      <p className="fsetup-note">{progress.finished ? t('me.finished') : t('me.unfinished')}</p>
      <FamilyButton data-testid="family-setup-doorway" onClick={() => void openRoute(FAMILY_SETUP_PATH)}
        tone={progress.finished ? 'quiet' : 'primary'}>
        {progress.finished ? t('me.again') : t('me.finish')}
      </FamilyButton>
    </FamilyCard>
  )
}
