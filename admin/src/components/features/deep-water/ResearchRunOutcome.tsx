import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { DeepWaterResearchRunView } from '@nessie/schemas'
import { useIsOrganizationAdmin } from '../../../facades/auth/hooks'
import { useRetryResearchDelivery } from '../../../facades/deep-water/mutations'
import { briefActionFailure } from './brief-action-errors'
import { cancelFailureCopy } from './deep-water-text'
import {
  blockedReasonCopy,
  reportNoun,
  requiresNewResearchBrief,
  retryDeliveryLabel,
  sourcesLabel,
} from './research-presentation'
import { ResearchArtifactActions } from './ResearchArtifactActions'
import { ResearchProgress } from './ResearchProgress'
import { startAgainPlace, type ResearchShownIn, type StartAgain } from './research-brief-origin'
import { useIntentActionId } from './useIntentActionId'

/**
 * Where a launched research stands, and what the viewer can do about it — the
 * one block the research card, a Knowledge › Research row and the brief dialog
 * all show (Rule zero: one component, never a second rendering). It never
 * calls a summary the full report (amendments N10), names a blocked delivery's
 * one remedy to the person whose remedy it is — everyone else is told only
 * what happened — and offers the artifacts once the result is delivered. A
 * cancel of a still-open research that did not go through (`cancelFailure`)
 * is said to whoever may cancel it, so they know to press Cancel again. While
 * the research starts or runs it streams where it stands (`ResearchProgress`).
 */

const documentHref = (report: { spaceId: string; pageId: string }): string =>
  `/knowledge-base?spaceId=${encodeURIComponent(report.spaceId)}&pageId=${encodeURIComponent(report.pageId)}`

export const ResearchRunOutcome = ({
  actionsOnly = false,
  projectedReceipt = false,
  meUserId,
  onStartAgain,
  run,
  shownIn,
}: {
  /**
   * Beside a DeepWater notice or result reply, whose own words already say
   * what happened and link the report: only the actions, never a second
   * telling of the same outcome.
   */
  actionsOnly?: boolean
  projectedReceipt?: boolean
  meUserId: string | null
  /**
   * A new brief pre-filled with this research's question, coming back where
   * it was asked (its reply thread included); null where none can open.
   */
  onStartAgain: StartAgain | null
  run: DeepWaterResearchRunView
  shownIn: ResearchShownIn
}) => {
  const { t } = useTranslation('deepWater')
  const retry = useRetryResearchDelivery()
  const actionId = useIntentActionId()
  const viewerIsOrganizationAdmin = useIsOrganizationAdmin()
  const [retryError, setRetryError] = useState<string | null>(null)
  const ownPersonResearch = run.origin.kind === 'person' && run.requestedByUserId !== null
    && run.requestedByUserId === meUserId

  const retryDelivery = () => {
    setRetryError(null)
    const id = actionId.take({ deliver: run.id })
    retry.mutate({ actionId: id, runId: run.id }, {
      onError: (error) => {
        const failure = briefActionFailure(error, 'deliver', viewerIsOrganizationAdmin)
        actionId.settle(failure.retrySameAction)
        setRetryError(failure.message)
      },
      onSuccess: () => actionId.settle(false),
    })
  }

  const lines: string[] = []
  switch (run.status) {
    case 'starting':
      lines.push(t('outcome.starting'))
      break
    case 'running':
      if (run.delivery.state !== 'blocked') {
        lines.push(t(shownIn === 'elsewhere' ? 'outcome.resultElsewhere' : 'outcome.resultHere'))
      }
      break
    case 'completed': {
      const sources = sourcesLabel(run.sourceCount)
      if (sources) lines.push(t('outcome.finishedWith', { sources }))
      if (run.reportKind === 'summary' && run.outputTier !== 'summary') lines.push(t('outcome.summaryNote'))
      if (run.truncated) lines.push(t('outcome.truncated', { report: reportNoun(run.reportKind) }))
      break
    }
    case 'failed':
      lines.push(t('outcome.failed'))
      break
    case 'cancelled':
      lines.push(t('outcome.cancelled'))
      break
    case 'drafting':
      break
  }

  const needsNewBrief = requiresNewResearchBrief(run)
  const requester = run.requestedByUserId !== null && run.requestedByUserId === meUserId
  const blocked = run.delivery.state === 'blocked' && run.delivery.blockedReason
  const underway = (run.status === 'running' || run.status === 'starting') && !blocked
  const hasStages = Boolean(run.stages?.length)
  const summaryIsReport = run.summary && run.report?.pageId === run.summary.pageId
    && run.report.spaceId === run.summary.spaceId
  const summaryAction = run.summary ? (
    <Link className={`admin-button admin-button-compact min-h-11! ${run.report && !summaryIsReport
      ? 'admin-button-secondary' : 'admin-button-primary'}`} to={documentHref(run.summary)}>
      {t('outcome.openSummary')}
    </Link>
  ) : null
  const reportAction = run.report && !summaryIsReport ? (
    <Link className="admin-button admin-button-primary admin-button-compact min-h-11!" to={documentHref(run.report)}>
      {t('outcome.openDocument', { report: reportNoun(run.reportKind) })}
    </Link>
  ) : null
  return (
    <div className="flex flex-col gap-2" data-testid="research-run-outcome">
      {actionsOnly ? null : lines.map((line) => <p className="text-sm text-[color:var(--tx2)]" key={line}>{line}</p>)}
      {!actionsOnly && (underway || hasStages) ? (
        <ResearchProgress reportAction={reportAction} run={run} summaryAction={summaryAction} />
      ) : null}
      {summaryAction && (actionsOnly || !hasStages) ? <div>{summaryAction}</div> : null}
      {!actionsOnly && run.cancelFailure && run.viewer.canCancel ? (
        <ResearchCancelFailure message={cancelFailureCopy(run.cancelFailure.code)} />
      ) : null}
      {blocked ? (
        <div className="flex flex-wrap items-center gap-2">
          {actionsOnly ? null : (
            <p className="text-sm text-[color:var(--warning-text)]">{blockedReasonCopy(blocked, run, meUserId)}</p>
          )}
          {!projectedReceipt && needsNewBrief && requester && onStartAgain ? <button
            className="admin-button admin-button-secondary admin-button-compact min-h-11!"
            onClick={() => onStartAgain('', { ...startAgainPlace(run), freshForRunId: run.id })} type="button">
            {t('common.newResearch')}
          </button> : null}
          {!projectedReceipt && !needsNewBrief && run.viewer.canRetryDelivery ? (
            <button
              className="admin-button admin-button-secondary admin-button-compact min-h-11!"
              disabled={retry.isPending}
              onClick={retryDelivery}
              type="button"
            >
              {retry.isPending ? t('outcome.retrying') : retryDeliveryLabel(blocked)}
            </button>
          ) : null}
        </div>
      ) : null}
      {retryError ? <p className="text-xs text-[color:var(--danger-text)]" role="alert">{retryError}</p> : null}
      {reportAction && (actionsOnly || !hasStages) ? <div>{reportAction}</div> : null}
      <ResearchArtifactActions run={run} />
      {!projectedReceipt && run.status === 'failed' && ownPersonResearch && onStartAgain && !needsNewBrief ? (
        <div>
          <button
            className="admin-button admin-button-secondary admin-button-compact min-h-11!"
            onClick={() => onStartAgain(run.topic, startAgainPlace(run))}
            type="button"
          >
            {t('outcome.startAgain')}
          </button>
        </div>
      ) : null}
    </div>
  )
}

/** Why the last cancel of a still-open research did not go through, said beside where Cancel is. */
export const ResearchCancelFailure = ({ message }: { message: string }) => (
  <p className="text-sm text-[color:var(--danger-text)]" data-testid="research-cancel-failure" role="alert">
    {message}
  </p>
)
