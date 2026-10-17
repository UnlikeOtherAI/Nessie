import type { CommsContactMerge, CommsContactSuggestion, CommsContactUnmergeResult } from '@nessie/schemas'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import {
  useAnswerSuggestion,
  useManagesEndpoint,
  useRetryCrmMerge,
  useUnmergeContact,
} from '../../../../facades/comms-contacts/hooks'
import { formatRelativeTime } from '../../../../i18n/formatters'
import { Notice } from '../../../primitives/Notice'
import { shortId } from '../../../shared/ActorName'
import { standingEndpoint } from './contact-presentation'
import type { ReviewContact } from './merge-review'
import { SuggestionRow } from './SuggestionRow'

const UNFINISHED = new Set(['failed', 'approval_required', 'denied'])

const UNMERGE_KEYS = {
  survivor_link_changed: 'merge.unmergeLinkChanged',
  hubspot_merged: 'merge.hubSpotUnmerge',
  crm_conflicts: 'merge.unmergeConflicts',
  crm_failed: 'merge.unmergeCrmFailed',
} as const

/**
 * The notices a contact carries only while they apply (surfaces.md §3.1):
 * its open suggestions, a merge whose CRM step did not finish, and the most
 * recent merge into it while it can still be undone. The conversation's
 * customer panel shows the suggestions alone (`merges={false}`).
 */
export const ContactNotices = ({ contact, merges = true, onReview }: {
  contact: ReviewContact
  merges?: boolean
  onReview: (suggestion: CommsContactSuggestion) => void
}) => {
  const { t, i18n } = useTranslation('commsCrm')
  const manages = useManagesEndpoint()
  const answer = useAnswerSuggestion()
  const unmerge = useUnmergeContact()
  const retry = useRetryCrmMerge()
  const [outcome, setOutcome] = useState<{ tone: 'danger' | 'success' | 'neutral'; text: string } | null>(null)
  const into = contact.merges.filter((merge) => merge.survivorId === contact.id && merge.unmergedAt === null)
  const unfinished = merges ? into.filter((merge) => UNFINISHED.has(merge.crm.state)) : []
  const undoable = merges ? into[0] : undefined
  const blocking = standingEndpoint([contact], manages)
  const actionStanding = contact.canAct ? undefined
    : blocking ? t('contact.standing', { endpoint: blocking }) : t('contact.standingAny')

  const unmergeOutcome = (merge: CommsContactMerge, result: CommsContactUnmergeResult) =>
    result.recordLink.status === 'not_restored'
      ? { tone: 'neutral' as const, text: t(UNMERGE_KEYS[result.recordLink.reason]) }
      : { tone: 'success' as const, text: t('merge.unmerged', { name: merge.mergedLabel }) }

  const runUnmerge = async (merge: CommsContactMerge) => {
    setOutcome(null)
    try {
      setOutcome(unmergeOutcome(merge, await unmerge.mutateAsync(merge.id)))
    } catch {
      setOutcome({ tone: 'danger', text: t('merge.unmergeFailed') })
    }
  }

  const runRetry = async (merge: CommsContactMerge) => {
    setOutcome(null)
    try {
      const crm = await retry.mutateAsync(merge.id)
      if (crm.state === 'done') setOutcome({ tone: 'success', text: t('merge.crmDone') })
    } catch {
      setOutcome({ tone: 'danger', text: t('merge.retryFailed') })
    }
  }

  return (
    <div className="grid gap-2 empty:hidden">
      {outcome ? (
        <Notice role={outcome.tone === 'danger' ? 'alert' : 'status'} tone={outcome.tone}>{outcome.text}</Notice>
      ) : null}
      {contact.suggestions.map((suggestion) => (
        <SuggestionRow
          busy={answer.isPending}
          from={contact.id}
          key={suggestion.id}
          manages={manages}
          onDismiss={(row) => answer.mutate({ id: row.id, to: 'dismissed' }, {
            onError: () => setOutcome({ tone: 'danger', text: t('suggestions.answerFailed') }),
          })}
          onReview={onReview}
          suggestion={suggestion}
        />
      ))}
      {unfinished.map((merge) => (
        <Notice key={`crm-${merge.id}`} tone="warning">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <span className="min-w-0 flex-1">
              {merge.crm.state === 'approval_required' ? t('merge.crmApproval')
                : t('merge.crmFailed', { error: merge.crm.error ?? t('merge.crmNoReason') })}
            </span>
            <button
              className="admin-button admin-button-secondary admin-button-compact"
              disabled={!contact.canAct || retry.isPending}
              onClick={() => void runRetry(merge)}
              title={actionStanding}
              type="button"
            >
              {retry.isPending ? t('merge.retrying') : t('merge.retry')}
            </button>
          </div>
        </Notice>
      ))}
      {undoable ? (
        <Notice tone="neutral">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <span className="min-w-0 flex-1">
              {t('merge.undone', {
                name: undoable.mergedLabel,
                actor: undoable.actor.label || shortId(undoable.actor.userId),
                when: formatRelativeTime(undoable.mergedAt, i18n.language),
              })}
            </span>
            <button
              className="admin-button admin-button-secondary admin-button-compact"
              disabled={!contact.canAct || unmerge.isPending}
              onClick={() => void runUnmerge(undoable)}
              title={actionStanding}
              type="button"
            >
              {unmerge.isPending ? t('merge.unmerging') : t('merge.unmerge')}
            </button>
          </div>
        </Notice>
      ) : null}
    </div>
  )
}
