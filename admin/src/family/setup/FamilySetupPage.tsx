import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useParams } from 'react-router-dom'
import type { FirstRunStepState } from '@nessie/schemas'

import { FAMILY_SETUP_PATH, forgetFamilySignUpAnswers } from '../../lib/family-sign-up'
import { useRedirect } from '../../navigation/redirect'
import { useOpenRoute } from '../../navigation/useOpenRoute'
import { FamilyButton, FamilyEmptyState, FamilyPage } from '../shell'
import { DoneStep } from './DoneStep'
import { EmailStep } from './EmailStep'
import { AddFamilyStep } from './AddFamilyStep'
import { HelpersStep } from './HelpersStep'
import { SetupStepFrame } from './SetupStepFrame'
import { WelcomeStep } from './WelcomeStep'
import { familySetupStepPath, isFamilySetupStep, stepAfter, stepBefore, type FamilySetupStep } from './steps'
import { useSetupProgress } from './useSetupProgress'
import '../helpers/family-helpers.css'
import './family-setup.css'

/**
 * The family's first run (`/family/setup`). The root forwards to the person's
 * next step; each step is its own route (`/family/setup/<step>`), so Back and a
 * reload stay on it. A step the person does not get forwards to the root.
 */
export const FamilySetupPage = () => {
  const { t } = useTranslation('family-setup')
  const { step: requested } = useParams()
  const progress = useSetupProgress()
  const redirect = useRedirect()
  const openRoute = useOpenRoute()
  const [busy, setBusy] = useState(false)
  const [failedStep, setFailedStep] = useState<FamilySetupStep | null>(null)
  const step = isFamilySetupStep(requested) && progress.steps.includes(requested) ? requested : null

  useEffect(() => {
    if (progress.isPending || progress.isError) return
    if (requested === undefined) redirect(familySetupStepPath(progress.next))
    else if (step === null) redirect(FAMILY_SETUP_PATH)
  }, [progress.isError, progress.isPending, progress.next, redirect, requested, step])

  if (progress.isError) {
    return (
      <FamilyPage title={t('title')}>
        <FamilyEmptyState
          action={<FamilyButton onClick={() => void progress.refetch()} tone="quiet">{t('retry')}</FamilyButton>}
          body={t('loadFailed')}
        />
      </FamilyPage>
    )
  }
  if (progress.isPending || step === null) {
    return <FamilyPage title={t('title')}><p className="fsetup-note" role="status">{t('loading')}</p></FamilyPage>
  }

  const pass = async (state: FirstRunStepState) => {
    setBusy(true)
    setFailedStep(null)
    try {
      await progress.record(step, state)
      const next = stepAfter(progress.steps, step)
      if (next) void openRoute(familySetupStepPath(next))
    } catch {
      setFailedStep(step)
    } finally {
      setBusy(false)
    }
  }
  // Done is the end: the whole setup is remembered as passed and the family chat opens.
  const finish = async (chatPath: string) => {
    setBusy(true)
    setFailedStep(null)
    try {
      await progress.record('done', 'done')
      forgetFamilySignUpAnswers()
      void openRoute(chatPath)
    } catch {
      setFailedStep('done')
    } finally {
      setBusy(false)
    }
  }
  const back = () => {
    const previous = stepBefore(progress.steps, step)
    if (previous) void openRoute(familySetupStepPath(previous))
  }
  const frame = { busy, onBack: back, onContinue: () => void pass('done'), onLater: () => void pass('later'),
    step, steps: progress.steps }
  const saveFailed = failedStep === step ? <p className="fsetup-error" role="alert">{t('saveFailed')}</p> : null

  return (
    <div className="fsetup" key={step}>
      {step === 'done' ? <DoneStep busy={busy} onOpen={(path) => void finish(path)} />
        : stepView(step, frame)}
      {saveFailed}
    </div>
  )
}

type Frame = Omit<Parameters<typeof SetupStepFrame>[0], 'title' | 'lede' | 'children'>

const stepView = (step: Exclude<FamilySetupStep, 'done'>, frame: Frame) => {
  switch (step) {
    case 'welcome': return <WelcomeStep frame={frame} />
    case 'email': return <EmailStep frame={frame} />
    case 'helpers': return <HelpersStep frame={frame} />
    case 'people': return <AddFamilyStep frame={frame} />
  }
}

/** What a step hands its frame: everything but its own words and content. */
export type SetupFrameProps = Frame
