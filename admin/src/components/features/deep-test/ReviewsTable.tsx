import { useTranslation } from 'react-i18next'

import { DataTable } from '../../shared/DataTable'
import type { Review } from './deep-test-model'
import { ReviewStatePill, useDeepTestWords } from './deep-test-words'

/** Every review of the project's repository, newest first: when, of which code, and what it came to. */
export const ReviewsTable = ({ reviews }: { reviews: Review[] }) => {
  const { t } = useTranslation('deepTest')
  const words = useDeepTestWords()
  return (
    <DataTable<Review>
      columns={[
        { key: 'started', header: t('reviews.started'), render: (review) => (
          <div className="grid min-w-0 gap-0.5">
            <span className="text-[color:var(--tx)]">{words.dateTime(review.startedAt)}</span>
            <span className="truncate font-mono text-xs text-[color:var(--tx3)]">
              {review.commit ? `${review.branch} · ${review.commit}` : review.branch}
            </span>
          </div>
        ) },
        { key: 'state', header: t('reviews.state'), width: '9rem',
          render: (review) => <ReviewStatePill state={review.state} /> },
        { key: 'findings', header: t('reviews.findings'), align: 'right', width: '7rem', render: (review) => (
          <span className="tabular-nums text-[color:var(--tx2)]">
            {review.state === 'finished' || review.findings > 0 ? words.number(review.findings) : '—'}
          </span>
        ) },
      ]}
      empty={null}
      expandable={false}
      label={t('reviews.label')}
      layout="fixed"
      rowKey={(review) => review.id}
      rows={reviews}
    />
  )
}
