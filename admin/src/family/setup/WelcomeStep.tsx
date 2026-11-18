import type { TFunction } from 'i18next'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { useSessionTeam } from '../../facades/projects/hooks'
import { readKeptFamilySignUpAnswers } from '../../lib/family-sign-up'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { FamilyCard, HelperPortrait } from '../shell'
import type { SetupFrameProps } from './FamilySetupPage'
import { SetupStepFrame } from './SetupStepFrame'
import { familySetupViewer, type FamilySetupViewer } from './steps'

/** The three lines of what happens next, for who the person is in the family. */
const welcomeLines = (viewer: FamilySetupViewer, t: TFunction<'family-setup'>) => {
  if (viewer.supervised) return [t('welcome.child.1'), t('welcome.child.2'), t('welcome.child.3')]
  if (viewer.madeTheFamily && viewer.parent) {
    return [t('welcome.maker.1'), t('welcome.maker.2'), t('welcome.maker.3')]
  }
  return [t('welcome.joined.1'), t('welcome.joined.2'), t('welcome.joined.3')]
}

/**
 * Welcome: the family's name, as the person told the family website when they
 * did (the answers kept for this tab), otherwise the family's own name, and
 * what happens next in three lines.
 */
export const WelcomeStep = ({ frame }: { frame: SetupFrameProps }) => {
  const { t } = useTranslation('family-setup')
  const { me } = useAuthSession()
  const team = useSessionTeam()
  const [kept] = useState(() => readKeptFamilySignUpAnswers())
  const name = kept?.name || team?.name || ''
  const viewer = familySetupViewer(me)
  return (
    <SetupStepFrame
      {...frame}
      continueLabel={t('welcome.start')}
      title={name ? t('welcome.title', { name }) : t('welcome.titleNoName')}
    >
      <FamilyCard className="fsetup-welcome">
        <HelperPortrait helper="nessie" label={t('welcome.nessie')} size={72} />
        <ol className="fsetup-lines">
          {welcomeLines(viewer, t).map((line) => <li key={line}>{line}</li>)}
        </ol>
      </FamilyCard>
    </SetupStepFrame>
  )
}
