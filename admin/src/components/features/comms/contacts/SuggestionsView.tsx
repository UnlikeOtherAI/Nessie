import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import type { ReactNode } from 'react'
import { PageBody, PageFooter } from '../../../shared/PageBody'
import { DEFAULT_PAGE_LIMIT, buildPageLabel, type CommsContactSuggestion } from '@nessie/schemas'
import { usePageSizePreference } from '../../../../facades/pagination/usePageSizePreference'
import { validPageSize } from '../../../../facades/pagination/page-size-preference'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'

import {
  useAnswerSuggestion,
  useContactSuggestions,
  useManagesEndpoint,
} from '../../../../facades/comms-contacts/hooks'
import { useTabParam } from '../../../../navigation/useTabParam'
import { Notice } from '../../../primitives/Notice'
import { TabBar } from '../../../primitives/TabBar'
import { PaginationFooter } from '../../../shared/PaginationFooter'
import { QueryState } from '../../../shared/QueryState'
import { RowList } from '../../../shared/RowList'
import { MergeReviewDialog } from './MergeReviewDialog'
import { SuggestionRow } from './SuggestionRow'

const STATUSES = ['open', 'dismissed'] as const

/**
 * Contacts › Merge suggestions (surfaces.md §2): Open and Dismissed, ranked as
 * every list ranks them. Merge opens the review in place and lands on the
 * contact that was kept; a link claim is answered on its contact's page, whose
 * link dialog pins the suggested record. Dismissed is the way back from ×.
 */
export const SuggestionsView = ({ teamId, toolbar }: { teamId: string; toolbar?: ReactNode }) => {
  const { t } = useTranslation('commsCrm')
  const navigate = useOpenRoute()
  const [params, setParams] = useSearchParams()
  const [status, setStatus] = useTabParam('status', STATUSES, 'open', { clears: ['page', 'review'] })
  const page = Math.max(0, Number(params.get('page') ?? '0') || 0)
  const [preferredLimit, saveLimit] = usePageSizePreference('merge-suggestions')
  const limit = validPageSize(params.get('limit')) ?? preferredLimit
  const suggestions = useContactSuggestions({ teamId, status, page, limit })
  const manages = useManagesEndpoint()
  const answer = useAnswerSuggestion()
  const [answerFailed, setAnswerFailed] = useState(false)
  const respond = (id: string, to: 'dismissed' | 'open') => answer.mutate({ id, to }, {
    onError: () => setAnswerFailed(true),
    onSuccess: () => setAnswerFailed(false),
  })
  const rows = suggestions.data?.rows ?? []
  const pageCount = suggestions.data?.pageCount ?? 1
  const reviewId = params.get('review')
  const reviewing = reviewId ? rows.find((row) => row.id === reviewId) : undefined

  const update = (values: Record<string, string | null>) => setParams((previous) => {
    const next = new URLSearchParams(previous)
    for (const [key, value] of Object.entries(values)) {
      if (value === null) next.delete(key)
      else next.set(key, value)
    }
    return next
  }, { replace: true })

  const review = (suggestion: CommsContactSuggestion) => {
    if (suggestion.kind === 'merge') update({ review: suggestion.id })
    else void navigate(`/comms/customers/${encodeURIComponent(suggestion.contact.id)}?link=1`)
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageBody className="gap-4">{toolbar}
      <TabBar
        ariaLabel={t('suggestions.tabs.label')}
        items={STATUSES.map((value) => ({ label: t(`suggestions.tabs.${value}`), value }))}
        onChange={setStatus}
        role="radiogroup"
        value={status}
      />
      {answerFailed ? <Notice role="alert" tone="danger">{t('suggestions.answerFailed')}</Notice> : null}
      <QueryState
        emptyLabel={status === 'open' ? t('suggestions.empty') : t('suggestions.emptyDismissed')}
        errorLabel={t('suggestions.loadFailed')}
        isEmpty={rows.length === 0}
        loadingLabel={t('suggestions.loading')}
        query={suggestions}
      >
        {() => (
          <RowList label={t('suggestions.title')}>
            {rows.map((suggestion) => (
              <li key={suggestion.id}>
                <SuggestionRow
                  busy={answer.isPending && answer.variables?.id === suggestion.id}
                  manages={manages}
                  onDismiss={(row) => respond(row.id, 'dismissed')}
                  onReopen={(row) => respond(row.id, 'open')}
                  onReview={review}
                  suggestion={suggestion}
                />
              </li>
            ))}
          </RowList>
        )}
      </QueryState>
      </PageBody>
      <PageFooter>
      {suggestions.data && suggestions.data.total > 0 ? (
        <PaginationFooter
          canNext={page + 1 < pageCount}
          canPrevious={page > 0}
          label={buildPageLabel({ total: suggestions.data.total }, page * limit, rows.length)}
          onPageChange={(next) => update({ page: next > 0 ? String(next) : null })}
          onPageSizeChange={(size) => {
            saveLimit(size)
            update({ limit: size === DEFAULT_PAGE_LIMIT ? null : String(size), page: null })
          }}
          page={page}
          pageCount={pageCount}
          pageSize={limit}
        />
      ) : null}
      </PageFooter>
      <MergeReviewDialog
        onClose={() => update({ review: null })}
        onMerged={(result) => {
          // The list's own entry forgets the review, so Back does not reopen it.
          update({ review: null })
          void navigate(`/comms/customers/${encodeURIComponent(result.survivorId)}`)
        }}
        open={Boolean(reviewId) && suggestions.isSuccess}
        pair={reviewing?.other ? { a: reviewing.contact.id, b: reviewing.other.id } : null}
        suggestion={reviewing}
      />
    </div>
  )
}
