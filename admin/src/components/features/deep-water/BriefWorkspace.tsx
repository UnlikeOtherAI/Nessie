import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'
import type { DeepWaterBriefView } from '@nessie/schemas'
import { useIsOrganizationAdmin } from '../../../facades/auth/hooks'
import { useDeepWaterViewerScope } from '../../../facades/deep-water/hooks'
import { deepWaterKeys } from '../../../facades/deep-water/keys'
import {
  useCancelResearchRun,
  useReplyToResearchBrief,
  useStartResearchBrief,
} from '../../../facades/deep-water/mutations'
import { Notice } from '../../primitives/Notice'
import { briefActionFailure } from './brief-action-errors'
import {
  NO_EDITS,
  editsPayload,
  effectiveBrief,
  layerEdits,
  payloadHasEdits,
  pillarCountForStart,
  pillarsProblem,
  withPillarsEdit,
  withReportDetailEdit,
  withSettingEdit,
} from './brief-edits'
import { BriefAnalysisSummary } from './BriefAnalysisSummary'
import { BriefConversation } from './BriefConversation'
import { BriefIdentityNotice } from './BriefIdentityNotice'
import { BriefPillarsEditor } from './BriefPillarsEditor'
import { BriefPlanComparison } from './BriefPlanComparison'
import { briefPlans } from './brief-plans'
import { BriefSettingsEditor, type SettingChange } from './BriefSettingsEditor'
import { answerShowsInFlight } from './brief-sent-action'
import { BriefStartBar } from './BriefStartBar'
import type { ResearchShownIn, StartAgain } from './research-brief-origin'
import { isResearchFinished, requiresNewResearchBrief } from './research-presentation'
import { ResearchRunOutcome } from './ResearchRunOutcome'
import { useBriefDraft } from './useBriefDraft'
import { useIntentActionId } from './useIntentActionId'

/**
 * One research brief, however far it has got (overview §1 goal 2): while it
 * is being agreed, the conversation with DeepWater's planner beside the
 * pillars and settings, with Start; once launched, where it stands and what
 * it produced. The requester of a person's brief edits and starts it; an
 * agent's brief is read-only here, and its requester may only cancel it — the
 * agent does the talking (nessie.md §7.2 `viewer`, decided by the server).
 */

export const BriefWorkspace = ({
  brief,
  meUserId,
  onStartAgain,
  shownIn,
}: {
  brief: DeepWaterBriefView
  meUserId: string
  onStartAgain: StartAgain
  shownIn: ResearchShownIn
}) => {
  const { t } = useTranslation('deepWater')
  const queryClient = useQueryClient()
  const scope = useDeepWaterViewerScope()
  const reply = useReplyToResearchBrief(brief.id)
  const start = useStartResearchBrief(brief.id)
  const cancel = useCancelResearchRun()
  const cancelId = useIntentActionId()
  const viewerIsOrganizationAdmin = useIsOrganizationAdmin()
  const {
    changed,
    dismissChanged,
    draft,
    inFlightEdits,
    markSent,
    replyIds: replyId,
    sendAgain,
    selectPlan,
    setEdits,
    setMessage,
    setOutputTier,
    setPublish,
    startIds: startId,
  } = useBriefDraft(brief)
  const { publish } = draft
  const [replyError, setReplyError] = useState<string | null>(null)
  const [startError, setStartError] = useState<string | null>(null)

  const drafting = brief.status === 'drafting'
  const sourceHeld = requiresNewResearchBrief(brief)
  // A Start refused while the brief was still being agreed says so until the
  // brief leaves drafting; once the research is starting, it no longer applies.
  useEffect(() => {
    if (!drafting) setStartError(null)
  }, [drafting])
  const ownBrief = brief.origin.kind === 'person' && brief.requestedByUserId === meUserId
  // A cancel accepted by the API but not carried out yet: DeepWater stops the
  // research a moment later, and until then nothing else is offered. One
  // DeepWater refused comes back with its error and can be tried again.
  const cancelInFlight = brief.pendingAction?.kind === 'cancel' && brief.pendingAction.error === null
  const cancelling = cancel.isPending || cancelInFlight
  // Local sent-action drafts use "start"; the persisted pending action is "launch".
  const launching = start.isPending || (brief.pendingAction?.kind === 'launch' && brief.pendingAction.error === null)
  // The person keeps editing locally while the planner works (F8); the server
  // decides whether a reply or Start is accepted right now. A brief being
  // discarded is not edited: its unsent edits stay in the draft, and come back
  // if the discard is refused.
  const canEditLocally = ownBrief && drafting && brief.revision !== null && !cancelling && !launching && !sourceHeld
  const edits = ownBrief && drafting && !sourceHeld ? draft.edits : NO_EDITS
  // What the person sees: DeepWater's brief, the edits of an action still in
  // flight, then their unsent edits on top. Only the unsent ones read "Not
  // sent yet" and ride on the next action.
  const effective = effectiveBrief(brief, layerEdits(inFlightEdits, edits))
  const unsent = effectiveBrief(brief, edits)
  const replying = brief.plannerTurn.status === 'replying'
  const plans = canEditLocally && brief.viewer.canEdit && !reply.isPending && !replying && !draft.sent
    ? briefPlans(brief, edits, draft.plans) : null

  const refetchBrief = () => {
    if (scope) void queryClient.invalidateQueries({ queryKey: deepWaterKeys.brief(brief.id, scope) })
  }

  const withEdits = (): { payload: ReturnType<typeof editsPayload>; problem: string | null } => {
    const payload = editsPayload(brief, edits)
    return { payload, problem: payload.pillars ? pillarsProblem(payload.pillars) : null }
  }

  const sendReply = (text: string) => {
    setReplyError(null)
    const { payload, problem } = withEdits()
    if (problem) {
      setReplyError(problem)
      return
    }
    const body = {
      message: text,
      ...(payloadHasEdits(payload) && brief.revision !== null ? { baseRevision: brief.revision, ...payload } : {}),
    }
    const actionId = replyId.take(body)
    const sent = { actionId, edits, kind: 'reply' as const, message: text, revision: brief.revision,
      typed: text === draft.message.trim() }
    reply.mutate({ actionId, ...body }, {
      onError: (error) => {
        const failure = briefActionFailure(error, 'reply', viewerIsOrganizationAdmin)
        replyId.settle(failure.retrySameAction)
        setReplyError(failure.message)
        if (failure.refetch) refetchBrief()
      },
      onSuccess: (answer) => {
        replyId.settle(false)
        markSent({ ...sent, seen: !answerShowsInFlight(sent, answer) })
      },
    })
  }

  const startResearch = () => {
    if (brief.revision === null) return
    setStartError(null)
    const { payload, problem } = withEdits()
    if (problem) {
      setStartError(problem)
      return
    }
    const body = { revision: brief.revision, ...payload, ...(publish ? { public: true } : {}),
      ...(draft.outputTier === 'summary' ? { outputTier: 'summary' as const } : {}) }
    const actionId = startId.take(body)
    const sent = { actionId, edits, kind: 'start' as const, message: '', revision: brief.revision, typed: false }
    start.mutate({ actionId, ...body }, {
      onError: (error) => {
        const failure = briefActionFailure(error, 'start', viewerIsOrganizationAdmin)
        startId.settle(failure.retrySameAction)
        setStartError(failure.message)
        if (failure.refetch) refetchBrief()
      },
      onSuccess: (answer) => {
        startId.settle(false)
        markSent({ ...sent, seen: !answerShowsInFlight(sent, answer) })
      },
    })
  }

  const cancelResearch = () => {
    setStartError(null)
    const actionId = cancelId.take({ cancel: brief.id })
    cancel.mutate({ actionId, runId: brief.id }, {
      onError: (error) => {
        const failure = briefActionFailure(error, 'cancel', viewerIsOrganizationAdmin)
        cancelId.settle(failure.retrySameAction)
        setStartError(failure.message)
      },
      onSuccess: () => cancelId.settle(false),
    })
  }

  const onSettingChange: SettingChange = (key, value) =>
    setEdits((current) => withSettingEdit(brief, current, key, value))

  const startBlockedReason = (): string | null => {
    if (reply.isPending || launching) return t('workspace.waitForChange')
    if (replying) return t('workspace.startAfterReply', { planner: brief.planner.displayName })
    if (!brief.viewer.canStart) return t('workspace.waitForChange')
    if (brief.revision === null) return t('workspace.startAfterAnswer', { planner: brief.planner.displayName })
    if (pillarCountForStart(brief, edits) === 0) return t('brief.addPillar')
    return edits.pillars ? pillarsProblem(edits.pillars) : null
  }

  return (
    <div className="flex flex-col gap-4" data-testid="research-brief-workspace">
      <BriefIdentityNotice brief={brief} meUserId={meUserId} onStartAgain={onStartAgain} />
      {changed.length > 0 ? (
        <Notice size="sm" tone="info">
          <span>
            {t('workspace.changedWhileEditing', { changed: changed.join(', ') })}
          </span>{' '}
          <button className="underline" onClick={dismissChanged} type="button">{t('common.ok')}</button>
        </Notice>
      ) : null}
      {drafting && brief.origin.kind === 'agent' ? (
        <p className="text-sm text-[color:var(--tx2)]">
          {t('workspace.agentDrafting')}
        </p>
      ) : null}
      {!drafting ? (
        <ResearchRunOutcome meUserId={meUserId} onStartAgain={onStartAgain} run={brief} shownIn={shownIn} />
      ) : null}

      {plans ? <BriefPlanComparison brief={brief} onSelect={selectPlan} plans={plans} /> : null}

      <div className="grid min-w-0 gap-6 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
        <BriefConversation
          brief={brief}
          canCompose={canEditLocally}
          canSend={brief.viewer.canEdit && canEditLocally}
          error={replyError}
          meUserId={meUserId}
          message={draft.message}
          onMessageChange={setMessage}
          onSend={sendReply}
          sendAgain={sendAgain}
          sending={reply.isPending}
        />
        <div className="flex min-w-0 flex-col gap-6">
          <BriefPillarsEditor
            editable={canEditLocally}
            edited={unsent.pillarsEdited}
            onChange={(pillars) => setEdits((current) => withPillarsEdit(brief, current, pillars))}
            onReset={() => setEdits((current) => withPillarsEdit(brief, current, brief.pillars))}
            pillars={effective.pillars}
          />
          <BriefSettingsEditor
            editable={canEditLocally}
            editedKeys={unsent.editedKeys}
            locked={effective.locked}
            onChange={onSettingChange}
            onReportDetailChange={(value) => setEdits((current) => withReportDetailEdit(brief, current, value))}
            settings={effective.settings}
          />
          <BriefAnalysisSummary
            analysis={brief.analysis}
            currentDepth={effective.settings.depth}
            onUseSuggestedDepth={canEditLocally && brief.analysis
              ? () => onSettingChange('depth', brief.analysis?.recommendedDepth ?? effective.settings.depth)
              : null}
          />
        </div>
      </div>

      {drafting || (brief.viewer.canCancel && !isResearchFinished(brief.status)) ? (
        <BriefStartBar
          blockedReason={startBlockedReason()}
          brief={brief}
          canOfferStart={ownBrief && drafting && !sourceHeld}
          cancelling={cancelling}
          error={startError}
          onCancel={brief.viewer.canCancel ? cancelResearch : null}
          onPublishChange={setPublish}
          onOutputTierChange={setOutputTier}
          onStart={startResearch}
          publish={publish}
          outputTier={draft.outputTier}
          starting={launching}
        />
      ) : null}
    </div>
  )
}
