import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { DeepWaterBriefView } from '@nessie/schemas'
import { Switch } from '../../primitives/Switch'
import { Select } from '../../shared/FormControls'
import { ResearchCancelFailure } from './ResearchRunOutcome'
import { cancelFailureCopy } from './deep-water-text'

/**
 * The foot of a brief: the person-only choice to publish the finished report
 * (nessie.md §7.9 — an agent's brief is always private, and Ledger enforces
 * that from the signed author), Start, and a way to give the research up.
 * Start is the dialog's one primary action; it is explained, not just greyed,
 * when it cannot be pressed yet.
 *
 * A cancel is its own state: from the moment it is sent until the research has
 * stopped, the bar says it is being discarded or stopped and offers neither
 * Cancel again nor Start — the API accepts a cancel at once, but DeepWater
 * stops the research a moment later. One that did not go through comes back
 * with its reason (`cancelFailure`) and Cancel is offered again — said here for
 * a brief still being agreed, and in the research's outcome above once it has
 * been started.
 */

export type StartBarProps = {
  brief: DeepWaterBriefView
  /** The requester's own brief, still being agreed: Start and the publish switch belong here. */
  canOfferStart: boolean
  /** A cancel is on its way or accepted, and the research has not stopped yet. */
  cancelling: boolean
  /** Why Start cannot be pressed yet, in words; null when it can. */
  blockedReason: string | null
  error: string | null
  onCancel: (() => void) | null
  onPublishChange: (publish: boolean) => void
  onOutputTierChange: (outputTier: 'full' | 'summary') => void
  outputTier: 'full' | 'summary'
  onStart: () => void
  publish: boolean
  starting: boolean
}

export const BriefStartBar = ({
  blockedReason,
  brief,
  canOfferStart,
  cancelling,
  error,
  onCancel,
  onPublishChange,
  onStart,
  publish,
  starting,
  onOutputTierChange,
  outputTier,
}: StartBarProps) => {
  const { t } = useTranslation('deepWater')
  const blockedId = useId()
  const [confirmingCancel, setConfirmingCancel] = useState(false)
  const personBrief = brief.origin.kind === 'person'
  const drafting = brief.status === 'drafting'
  const cancelWord = t(drafting ? 'startBar.discardBrief' : 'startBar.cancelResearch')
  const offerStart = canOfferStart && !cancelling

  return (
    <div className="contents" data-testid="research-brief-start">
      <div className="flex flex-col gap-4 border-t border-[color:var(--sep)] pt-4">
        {offerStart ? (
          <label className="flex flex-col gap-1 text-sm">
            <span>{t('startBar.output')}</span>
            <Select className="min-h-11!" disabled={starting} onChange={(event) => onOutputTierChange(event.target.value as 'full' | 'summary')}
              value={outputTier}>
              <option value="full">{t('startBar.fullReport')}</option>
              <option value="summary">{t('startBar.summaryOnly')}</option>
            </Select>
            {outputTier === 'summary' ? <span className="text-xs text-[color:var(--tx3)]">
              {t('startBar.summaryHelp')}
            </span> : null}
          </label>
        ) : null}
        {offerStart ? (
          <div className="flex items-start gap-3 py-2.5 [&>button]:relative [&>button]:before:absolute [&>button]:before:-inset-y-2.5 [&>button]:before:inset-x-0">
            <Switch checked={publish} disabled={starting} label={t('startBar.publish')} onChange={onPublishChange} />
            <div className="flex flex-col">
              <span className="text-sm font-medium text-[color:var(--tx)]">{t('startBar.publish')}</span>
              <span className="text-xs text-[color:var(--tx3)]">
                {t('startBar.publishHelp')}
              </span>
            </div>
          </div>
        ) : null}
        {!personBrief ? (
          <p className="text-xs text-[color:var(--tx3)]">
            {t('startBar.agentPrivate')}
          </p>
        ) : null}

      </div>
      {/* Only actions stay pinned; report options scroll above them on phones. */}
      <div className="sticky -bottom-6 -mx-6 -mb-6 border-t border-[color:var(--sep)] bg-[color:var(--panel)] px-6 pb-6 pt-3">
        {offerStart && publish ? (
          <p className="mb-2 text-sm text-[color:var(--tx2)]">{t('startBar.publicNotice')}</p>
        ) : null}
        <div className="flex flex-wrap items-center justify-end gap-2">
          {brief.ready && drafting && !cancelling ? (
            <span className="mr-auto text-xs text-[color:var(--tx2)]">{t('startBar.ready')}</span>
          ) : null}
          {cancelling ? (
            <span className="text-sm text-[color:var(--tx2)]" data-testid="research-brief-cancelling" role="status">
              {t(drafting ? 'startBar.discarding' : 'startBar.stopping')}
            </span>
          ) : null}
          {onCancel && !cancelling && !confirmingCancel ? (
            <button className="admin-button admin-button-secondary min-h-11!" onClick={() => setConfirmingCancel(true)} type="button">
              {cancelWord}
            </button>
          ) : null}
          {onCancel && !cancelling && confirmingCancel ? (
            <span className="flex flex-wrap items-center gap-2" role="group" aria-label={cancelWord}>
              <span className="text-sm text-[color:var(--tx2)]">
                {t(drafting ? 'startBar.confirmDiscard' : 'startBar.confirmStop')}
              </span>
              <button
                className="admin-button admin-button-secondary admin-button-danger min-h-11!"
                onClick={() => {
                  setConfirmingCancel(false)
                  onCancel()
                }}
                type="button"
              >
                {t(drafting ? 'startBar.discard' : 'startBar.stop')}
              </button>
              <button className="admin-button admin-button-secondary min-h-11!" onClick={() => setConfirmingCancel(false)} type="button">
                {t('startBar.keep')}
              </button>
            </span>
          ) : null}
          {offerStart ? (
            <button
              aria-describedby={blockedReason ? blockedId : undefined}
              className="admin-button admin-button-primary min-h-11!"
              disabled={blockedReason !== null || starting}
              onClick={onStart}
              title={blockedReason ?? undefined}
              type="button"
            >
              {starting ? t('common.starting') : t(outputTier === 'summary' ? 'startBar.startSummary' : 'startBar.startFull')}
            </button>
          ) : null}
        </div>
        {offerStart && blockedReason ? (
          <p className="mt-2 text-sm text-[color:var(--tx3)]" id={blockedId}>{blockedReason}</p>
        ) : null}
        {drafting && !cancelling && onCancel && brief.cancelFailure ? (
          <ResearchCancelFailure message={cancelFailureCopy(brief.cancelFailure.code)} />
        ) : null}
        {error ? <p className="text-sm text-[color:var(--danger-text)]" role="alert">{error}</p> : null}
      </div>
    </div>
  )
}
