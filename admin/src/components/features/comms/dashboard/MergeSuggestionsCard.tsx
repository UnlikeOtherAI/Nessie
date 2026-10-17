import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import type { CommsContactSuggestion } from '@nessie/schemas'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import {
  useAnswerSuggestion,
  useContactSuggestions,
  useManagesEndpoint,
} from '../../../../facades/comms-contacts/hooks'
import { Notice } from '../../../primitives/Notice'
import { MergeReviewDialog } from '../contacts/MergeReviewDialog'
import { SuggestionRow } from '../contacts/SuggestionRow'
import { DashboardCard, DashboardPager } from './DashboardCard'

const CARD_ROWS = 5

/**
 * The Dashboard's Merge suggestions card (contact-identities/surfaces.md §6):
 * five open suggestions for the page's team, answered in place — Merge opens
 * the review over the Dashboard and the row leaves when it is done. It is not
 * drawn when there is nothing to answer: an empty card decides nothing, and
 * the Contacts menu already names the capability with its count.
 */
export const MergeSuggestionsCard = ({ onPage, onReview, page, review, teamId }: {
  onPage: (page: number) => void
  /** Opens, or with null closes, the review of one suggestion (`?review=`). */
  onReview: (suggestionId: string | null) => void
  /** One-based, as the card's pager speaks it. */
  page: number
  review: string | null
  teamId: string
}) => {
  const { t } = useTranslation('commsCrm')
  const navigate = useOpenRoute()
  const suggestions = useContactSuggestions({ teamId, status: 'open', page: page - 1, limit: CARD_ROWS })
  const manages = useManagesEndpoint()
  const answer = useAnswerSuggestion()
  const [answerFailed, setAnswerFailed] = useState(false)
  const data = suggestions.data
  const reviewing = review ? data?.rows.find((row) => row.id === review) : undefined
  const dialog = (
    <MergeReviewDialog
      onClose={() => onReview(null)}
      onMerged={() => onReview(null)}
      open={Boolean(review) && suggestions.isSuccess}
      pair={reviewing?.other ? { a: reviewing.contact.id, b: reviewing.other.id } : null}
      suggestion={reviewing}
    />
  )
  if (!data || data.total === 0) return dialog

  const answerRow = (suggestion: CommsContactSuggestion) => {
    if (suggestion.kind === 'merge') onReview(suggestion.id)
    else void navigate(`/comms/customers/${encodeURIComponent(suggestion.contact.id)}?link=1`)
  }
  const viewAll = `/comms/customers?${new URLSearchParams({ view: 'suggestions', ...(teamId ? { team: teamId } : {}) })}`

  return (
    <>
      <DashboardCard
        footer={(
          <>
            <DashboardPager onPage={onPage} page={data.page} pageCount={data.pageCount} />
            <Link className="admin-button admin-button-secondary admin-button-compact" to={viewAll}>
              {t('suggestions.viewAll')}
            </Link>
          </>
        )}
        labelId="comms-dashboard-merge-suggestions"
        title={t('suggestions.cardTitle', { count: data.total })}
      >
        {answerFailed ? (
          <Notice className="mt-2" role="alert" tone="danger">{t('suggestions.answerFailed')}</Notice>
        ) : null}
        <div className="-mx-4 mb-1 mt-2 divide-y divide-[color:var(--sep)]">
          {data.rows.map((suggestion) => (
            <SuggestionRow
              busy={answer.isPending && answer.variables?.id === suggestion.id}
              key={suggestion.id}
              manages={manages}
              onDismiss={(row) => answer.mutate({ id: row.id, to: 'dismissed' }, {
                onError: () => setAnswerFailed(true),
                onSuccess: () => setAnswerFailed(false),
              })}
              onReview={answerRow}
              suggestion={suggestion}
            />
          ))}
        </div>
      </DashboardCard>
      {dialog}
    </>
  )
}
