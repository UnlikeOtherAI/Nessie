import { useTranslation } from 'react-i18next'

import { Pill } from '../../primitives/Pill'
import { DataTable } from '../../shared/DataTable'
import type { Review } from '../../../lib/deep-test-model'
import { ReviewStatePill, TrackPill, useDeepTestWords } from './deep-test-words'

/** Every review of the project, newest first: when, of which code, and what came of it. A row opens its findings. */
export const ReviewsTable = ({ current, onShow, reviews, withTracks }: {
  /** The review the page shows now. */
  current: string
  onShow?: (reviewId: string) => void
  reviews: Review[]
  withTracks: boolean
}) => {
  const { t } = useTranslation('deepTest')
  const words = useDeepTestWords()
  return (
    <DataTable<Review>
      columns={[
        {
          key: 'started',
          header: t('reviews.started'),
          render: (review) => (
            <div className="grid min-w-0 gap-0.5">
              <span className="flex flex-wrap items-center gap-2 text-[color:var(--tx)]">
                {words.dateTime(review.startedAt)}
                {onShow && review.id === current ? (
                  <Pill height="control" tone="muted" uppercase={false}>{t('reviews.shown')}</Pill>
                ) : null}
                <span className="sm:hidden"><ReviewStatePill paused={review.paused} state={review.state} /></span>
              </span>
              <span className="truncate font-mono text-xs text-[color:var(--tx3)]">
                {review.commit ? `${review.branch} · ${review.commit}` : review.branch}
              </span>
            </div>
          ),
        },
        ...(withTracks ? [{
          key: 'tracks',
          header: t('reviews.tracks'),
          hideWhenNarrow: true,
          width: '16rem',
          render: (review: Review) => (
            <div className="flex flex-wrap gap-1">
              {(review.tracks?.length ? review.tracks : review.parts.map((part) => part.kind))
                .map((track) => <TrackPill key={track} track={track} />)}
            </div>
          ),
        }] : []),
        {
          key: 'state',
          header: t('reviews.state'),
          hideBelow: 'sm',
          width: '9rem',
          render: (review) => <ReviewStatePill paused={review.paused} state={review.state} />,
        },
        {
          key: 'findings',
          header: t('reviews.findings'),
          align: 'right',
          width: '7rem',
          render: (review) => (
            <span className="tabular-nums text-[color:var(--tx2)]">
              {review.state === 'finished' || review.findings > 0 ? words.number(review.findings) : '—'}
            </span>
          ),
        },
      ]}
      empty={null}
      expandable={false}
      label={t('reviews.label')}
      layout="fixed"
      onRowClick={onShow ? (review) => onShow(review.id) : undefined}
      rowActionLabel={(review) => t('reviews.show', { date: words.dateTime(review.startedAt) })}
      rowKey={(review) => review.id}
      rows={reviews}
    />
  )
}
