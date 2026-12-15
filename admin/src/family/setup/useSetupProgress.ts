import { useCallback, useRef } from 'react'
import {
  FIRST_RUN_SETTING_KEY, parseFirstRunProgress, type FirstRunProgress, type FirstRunStepState,
} from '@nessie/schemas'

import { settingFor, useScopedSettings, useWriteScopedSetting } from '../../facades/settings/hooks'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import {
  familySetupViewer, nextSetupStep, setupFinished, setupStepsFor, withStep, type FamilySetupStep,
} from './steps'

const KEYS = [FIRST_RUN_SETTING_KEY] as const

/**
 * Where this person is in the family's setup: their steps, which they have
 * passed, and how to record the next one. The record is their own
 * personal-only setting (`person.firstRun`, written at `scope: 'user'` through
 * the ordinary settings route), so they come back to the next step on any
 * device. Home can read the same hook to offer "Finish setting up".
 */
export const useSetupProgress = () => {
  const { me } = useAuthSession()
  const settings = useScopedSettings('user', KEYS)
  const write = useWriteScopedSetting()
  const progress = parseFirstRunProgress(settingFor(settings.data, FIRST_RUN_SETTING_KEY)?.value)
  const steps = setupStepsFor(familySetupViewer(me))
  // Presses can follow each other faster than the read refreshes; each write
  // carries every step recorded so far in this tab, never an older copy.
  const latest = useRef<FirstRunProgress | null>(null)
  if (settings.isSuccess && latest.current === null) latest.current = progress

  const record = useCallback((step: FamilySetupStep, state: FirstRunStepState) => {
    const next = withStep(latest.current ?? progress, step, state)
    latest.current = next
    return write.mutateAsync({ key: FIRST_RUN_SETTING_KEY, scope: 'user', value: next, locked: false })
  }, [progress, write])

  return {
    isError: settings.isError,
    isPending: settings.isPending,
    refetch: settings.refetch,
    steps,
    progress,
    next: nextSetupStep(steps, progress),
    finished: setupFinished(steps, progress),
    record,
    recordFailed: write.isError,
  }
}
