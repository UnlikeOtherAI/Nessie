import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { FamilyButton, FamilyPage } from '../shell'
import { SETUP_STEPS_THAT_CAN_WAIT, stepBefore, stepCount, type FamilySetupStep } from './steps'

/**
 * One setup step on its own screen (mockups/e-onboarding.html,
 * k-connect-notes.html): where the person is ("Step 2 of 4"), the step's
 * question as the screen's heading, one sentence, what the step needs, and
 * the way on. Back returns to the previous step; "Do this later" is offered
 * only on a step that can wait. The press itself is the caller's.
 */
export const SetupStepFrame = ({
  busy = false, children, continueLabel, lede, onBack, onContinue, onLater, step, steps, title,
}: {
  busy?: boolean
  children?: ReactNode
  continueLabel?: string
  lede?: string
  onBack: () => void
  onContinue: () => void
  onLater: () => void
  step: FamilySetupStep
  steps: readonly FamilySetupStep[]
  title: string
}) => {
  const { t } = useTranslation('family-setup')
  const count = stepCount(steps, step)
  const back = stepBefore(steps, step)
  return (
    <FamilyPage subtitle={count ? t('count', count) : undefined} title={title}>
      <div className="fsetup-step" data-setup-step={step}>
        {lede ? <p className="fsetup-lede">{lede}</p> : null}
        {children}
        <div className="fsetup-actions">
          {back ? (
            <FamilyButton className="fsetup-back" disabled={busy} onClick={onBack} tone="quiet">
              {t('back')}
            </FamilyButton>
          ) : null}
          <FamilyButton className="fsetup-continue" data-testid="family-setup-continue" disabled={busy}
            onClick={onContinue}>
            {continueLabel ?? t('continue')}
          </FamilyButton>
        </div>
        {SETUP_STEPS_THAT_CAN_WAIT.has(step) ? (
          <button className="fsetup-later" data-testid="family-setup-later" disabled={busy} onClick={onLater}
            type="button">
            {t('later')}
          </button>
        ) : null}
      </div>
    </FamilyPage>
  )
}
