import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { DeepWaterActiveRunConflict } from '@nessie/schemas'
import { isResearchNotFound, useDeepWaterReadiness, useResearchRun } from '../../../facades/deep-water/hooks'
import {
  hasResearchStopped,
  useCancelResearchRun,
  useSetDeepWaterTeamEnabled,
} from '../../../facades/deep-water/mutations'
import { useActorNames } from '../../shared/ActorName'
import { briefActionFailure } from './brief-action-errors'
import {
  cancelOfferedAgain,
  deepWaterTeamControls,
  openResearchStanding,
  teamChangeFailure,
  type TeamChangeFailure,
} from './deep-water-team-copy'
import { isResearchFinished } from './research-presentation'
import { useIntentActionId } from './useIntentActionId'

export function useTeamResearch() {
  const { t } = useTranslation('deepWater')
  const readiness = useDeepWaterReadiness()
  const setEnabled = useSetDeepWaterTeamEnabled()
  const [confirmingOff, setConfirmingOff] = useState(false)
  const [failure, setFailure] = useState<TeamChangeFailure | null>(null)
  // Every refusal of a change, counted, and the research this owner has asked
  // to cancel, by run id, with the count it was asked at. A cancel is accepted
  // before DeepWater has stopped the research, so trying the change again
  // meanwhile is refused by the same research; whether that is the cancel
  // still on its way or one that did not go through, the research's own view
  // says — and for an owner who may not read it, a refusal since the cancel
  // is all there is to go on.
  const [refusals, setRefusals] = useState(0)
  // The count as of now, for a cancel accepted after a render that saw fewer.
  const refusalsSoFar = useRef(0)
  const [cancelRequested, setCancelRequested] = useState<ReadonlyMap<string, number>>(() => new Map())

  if (readiness.state === null) return { unread: true, readiness } as const
  const state = readiness.state
  const teamEnabled = readiness.product?.teamEnablement?.enabled === true
  const controls = deepWaterTeamControls(state, teamEnabled, readiness.viewerIsOrganizationAdmin)

  const change = (enabled: boolean) => {
    setFailure(null)
    setEnabled.mutate(enabled, {
      onError: (error) => {
        refusalsSoFar.current += 1
        setRefusals(refusalsSoFar.current)
        setFailure(teamChangeFailure(error))
      },
      // Refused or done, the confirm has had its answer; a refusal is said on
      // the hero, beside the research that caused it.
      onSettled: () => setConfirmingOff(false),
    })
  }

  const requestedAt = failure?.kind === 'open_research' ? cancelRequested.get(failure.run.id) : undefined

  const conflict = failure?.kind === 'open_research' ? {
    canCancel: readiness.viewerCanChangeTeam,
    cancelRequested: requestedAt !== undefined,
    onCancelRequested: () => {
      const runId = failure.run.id
      setCancelRequested((current) => new Map(current).set(runId, refusalsSoFar.current))
    },
    refusedAgain: requestedAt !== undefined && refusals > requestedAt,
    run: failure.run,
    viewerIsOrganizationAdmin: readiness.viewerIsOrganizationAdmin,
  } : null
  return { unread: false, t, readiness, state, teamEnabled, controls, change, setEnabled, confirmingOff,
    setConfirmingOff, failure, conflict } as const
}

export const useOpenResearch = ({ canCancel, cancelRequested, onCancelRequested,
  refusedAgain, run, viewerIsOrganizationAdmin }: {
  canCancel: boolean
  cancelRequested: boolean
  onCancelRequested: () => void
  refusedAgain: boolean
  run: DeepWaterActiveRunConflict
  viewerIsOrganizationAdmin: boolean
}) => {
  const { t } = useTranslation('deepWater')
  const resolveActor = useActorNames()
  const cancel = useCancelResearchRun()
  const actionId = useIntentActionId()
  const [error, setError] = useState<string | null>(null)
  const [stoppedOnAnswer, setStoppedOnAnswer] = useState(false)
  const watched = useResearchRun(run.id)
  const view = watched.data?.id === run.id ? watched.data : null
  const requester = run.requestedByUserId ? resolveActor('user', run.requestedByUserId) : null

  const standing = openResearchStanding({
    canCancel,
    cancelRequested,
    refusedAgain,
    stoppedOnAnswer,
    unreadable: watched.isError && isResearchNotFound(watched.error),
    view: view ? { cancelFailed: view.cancelFailure !== null, finished: isResearchFinished(view.status) } : null,
  })
  const offerCancel = standing === 'can_cancel' || cancelOfferedAgain(standing)

  const cancelRun = () => {
    setError(null)
    const id = actionId.take({ cancel: run.id })
    cancel.mutate({ actionId: id, runId: run.id }, {
      onError: (failure) => {
        const read = briefActionFailure(failure, 'cancel', viewerIsOrganizationAdmin)
        actionId.settle(read.retrySameAction)
        setError(read.message)
      },
      onSuccess: (answer) => {
        actionId.settle(false)
        onCancelRequested()
        if (hasResearchStopped(answer)) setStoppedOnAnswer(true)
      },
    })
  }

  return { t, requester, standing, offerCancel, view, cancelRun, cancel, error }
}
