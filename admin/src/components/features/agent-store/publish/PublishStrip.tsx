import type { AgentStoreAudience, AgentStoreGateBlocker, AgentStoreVersionDetail } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import { Notice } from '../../../primitives/Notice'
import { Select } from '../../../shared/FormControls'
import { removedTotal } from './publish-view'

type PublishStripProps = {
  busy: boolean
  onAudienceChange: (audience: AgentStoreAudience) => void
  onPrepareAgain: () => void
  version: AgentStoreVersionDetail
}

/**
 * The gate, in words, under the header: what is being prepared, what was
 * taken out, what is left to do, and — once nothing is — that it is ready.
 * Every number is the server's; the screen computes none of them.
 */
export const PublishStrip = ({ busy, onAudienceChange, onPrepareAgain, version }: PublishStripProps) => {
  const { t } = useTranslation('agentStore')
  const { gate } = version
  const audienceLabel: Record<AgentStoreAudience, string> = {
    global: t('publish.audienceGlobal'),
    organization: t('publish.audienceOrganization'),
    team: t('publish.audienceTeam'),
  }
  const failure = version.failure
    ? {
      agent_gone: t('publish.failureAgentGone'),
      internal: t('publish.failureInternal'),
      model_unavailable: t('publish.failureModel'),
      over_limit: t('publish.failureLimit'),
      source_unreadable: t('publish.failureSource'),
    }[version.failure]
    : null

  if (version.status === 'failed') {
    return (
      <Notice data-testid="publish-strip-failed" role="alert" tone="danger">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span>{t('publish.stripFailed')} {failure}</span>
          <button
            className="admin-button admin-button-compact admin-button-secondary"
            data-testid="publish-prepare-again"
            disabled={busy}
            onClick={onPrepareAgain}
            type="button"
          >
            {t('publish.prepareAgain')}
          </button>
        </div>
      </Notice>
    )
  }

  if (version.status === 'preparing') {
    const { done, total } = version.progress
    return (
      <div className="grid gap-2" data-testid="publish-strip-preparing" role="status">
        <progress
          aria-label={t('publish.stripPreparing', { done, total })}
          className="h-1.5 w-full accent-[var(--accent)]"
          max={Math.max(1, total)}
          value={done}
        />
        <p className="text-sm text-[color:var(--tx2)]">{t('publish.stripPreparing', { done, total })}</p>
      </div>
    )
  }

  const included = version.items.filter((item) => item.included).length
  const removed = removedTotal(version.removed)
  const todo = [
    gate.toFix > 0 ? t('publish.stripToFix', { count: gate.toFix }) : null,
    gate.toDecide > 0 ? t('publish.stripToDecide', { count: gate.toDecide }) : null,
    gate.unchecked > 0 ? t('publish.stripUnchecked', { count: gate.unchecked }) : null,
  ].filter(Boolean)
  const ready = {
    global: t('publish.stripReadyGlobal'),
    organization: t('publish.stripReadyOrganization'),
    team: t('publish.stripReadyTeam'),
  }[version.audience]
  const blockerLabel = (blocker: AgentStoreGateBlocker): string => ({
    audience_not_allowed: t('publish.gateAudience'),
    findings_to_decide: t('publish.gateToDecide', { count: gate.toDecide }),
    findings_to_fix: t('publish.gateToFix', { count: gate.toFix }),
    listing_incomplete: t('publish.gateListing'),
    still_preparing: t('publish.gateStillPreparing'),
    unchecked_items: t('publish.gateUnchecked'),
  }[blocker])

  return (
    <div
      className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between"
      data-gate-ready={gate.ready ? 'true' : 'false'}
      data-testid="publish-strip"
    >
      <div className="min-w-0">
        <p className="text-sm text-[color:var(--tx)]" data-testid="publish-strip-summary">
          {[
            t('publish.stripItems', { count: included }),
            removed > 0 ? t('publish.stripRemoved', { count: removed }) : null,
          ].filter(Boolean).join(' · ')}
          {' · '}
          {gate.ready ? (
            <span className="text-[color:var(--success-text)]">{ready}</span>
          ) : (
            <strong className="font-semibold text-[color:var(--warning-text)]">{todo.join(' · ')}</strong>
          )}
        </p>
        {!gate.ready && gate.blockers.length > 0 ? (
          <p className="mt-1 text-xs text-[color:var(--tx3)]" data-testid="publish-strip-reason">
            {t('publish.gateFirst', { list: gate.blockers.map(blockerLabel).join(', ') })}
          </p>
        ) : null}
        {version.reviewNote ? (
          <div className="mt-3" data-testid="publish-review-note">
            <p className="text-xs text-[color:var(--tx3)]">{t('publish.reviewNote')}</p>
            <blockquote
              className={[
                'mt-1 whitespace-pre-line border-l-2 border-[color:var(--warning-border)] pl-3',
                'text-sm text-[color:var(--tx)]',
              ].join(' ')}
            >
              {version.reviewNote}
            </blockquote>
          </div>
        ) : null}
      </div>
      {version.audiences.length > 1 ? (
        <label className="flex shrink-0 items-center gap-2 text-xs text-[color:var(--tx3)]">
          {t('publish.audienceHeading')}
          <Select
            data-testid="publish-audience-select"
            disabled={busy}
            onChange={(event) => onAudienceChange(event.target.value as AgentStoreAudience)}
            size="compact"
            value={version.audience}
          >
            {version.audiences.map((audience) => (
              <option key={audience} value={audience}>{audienceLabel[audience]}</option>
            ))}
          </Select>
        </label>
      ) : null}
    </div>
  )
}
