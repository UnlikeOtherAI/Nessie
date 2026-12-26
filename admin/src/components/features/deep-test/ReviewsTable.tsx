import { useTranslation } from 'react-i18next'

import { DataTable } from '../../shared/DataTable'
import type { Review } from '../../../lib/deep-test-model'
import { ReviewStatePill, TrackPill, useDeepTestWords } from './deep-test-words'

/** Every review of the project's repository, newest first: when, tracks, code revision, and result. */
export const ReviewsTable = ({ reviews }: { reviews: Review[] }) => {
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
              <span className="text-[color:var(--tx)]">{words.dateTime(review.startedAt)}</span>
              <span className="truncate font-mono text-xs text-[color:var(--tx3)]">
                {review.commit ? `${review.branch} · ${review.commit}` : review.branch}
              </span>
            </div>
          ),
        },
        {
          key: 'tracks',
          header: t('reviews.tracks'),
          hideWhenNarrow: true,
          width: '16rem',
          render: (review) => {
            const tracks = review.tracks?.length ? review.tracks : review.parts.map((p) => p.kind)
            return (
              <div className="flex flex-wrap gap-1">
                {tracks.map((track) => (
                  <TrackPill key={track} track={track} />
                ))}
              </div>
            )
          },
        },
        {
          key: 'state',
          header: t('reviews.state'),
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
      rowKey={(review) => review.id}
      rows={reviews}
    />
  )
}
