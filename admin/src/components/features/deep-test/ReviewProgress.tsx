import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '../../primitives/Button'
import { Card } from '../../shared/Card'
import { ConfirmDialog } from '../../shared/ConfirmDialog'
import {
  partProgress, reviewProgress, trackReason, type Review, type ReviewPart, type ReviewPartKind,
} from '../../../lib/deep-test-model'
import { ReviewStatePill, TrackPill, useDeepTestWords } from './deep-test-words'

type ReviewControl = (input: {
  action: 'cancel' | 'pause' | 'resume' | 'retry-blocked'
  track?: ReviewPartKind
}) => void

const ProgressBar = ({ label, percent, thin = false }: { label: string; percent: number; thin?: boolean }) => (
  <div aria-label={label} aria-valuemax={100} aria-valuemin={0} aria-valuenow={percent} role="progressbar"
    className={`${thin ? 'h-1.5' : 'h-2'} w-full overflow-hidden rounded-full bg-[color:var(--overlay)]`}>
    <div className="h-full rounded-full bg-[color:var(--accent)] transition-[width] duration-300"
      style={{ width: `${percent}%` }} />
  </div>
)

/**
 * How far one track has come, and what can be done with it. A review's only track is the whole review,
 * whose bar says the rest.
 */
const TrackProgress = ({ busy, onControl, onStop, only, part, review }: {
  busy: boolean
  onControl?: ReviewControl
  onStop: (track: ReviewPartKind) => void
  only: boolean
  part: ReviewPart
  review: Review
}) => {
  const { t } = useTranslation('deepTest')
  const words = useDeepTestWords()
  const percent = Math.round(partProgress(part) * 100)
  const state = part.state ?? review.state
  const paused = part.state ? part.paused === true : review.paused === true
  // DeepTest can only try a failed track again when it is Decepticon's.
  const canRetry = state === 'stuck' || (state === 'failed' && part.kind === 'decepticon')
  const canStop = paused || state === 'preparing' || state === 'running' || state === 'stuck'
  const reason = trackReason(part, state)
  const why = reason ? (
    <p className="mr-auto text-xs text-[color:var(--tx3)]">
      {reason.kind === 'noRules' ? t('tracks.reason.noRules')
        : reason.kind === 'unfinished' ? t('tracks.reason.unfinished', { count: reason.count }) : reason.text}
    </p>
  ) : null
  const control = (action: 'pause' | 'resume' | 'retry-blocked', label: string) => (
    <Button compact disabled={busy} onClick={() => onControl?.({ action, track: part.kind })}>{label}</Button>
  )
  const controls = onControl && review.jobId ? (
    <div className="flex flex-wrap gap-1.5">
      {state === 'running' ? control('pause', t('tracks.control.pause')) : null}
      {paused ? control('resume', t('tracks.control.resume')) : null}
      {canRetry ? control('retry-blocked', t('tracks.control.retry')) : null}
      {canStop ? (
        <Button compact disabled={busy} onClick={() => onStop(part.kind)}>{t('tracks.control.cancel')}</Button>
      ) : null}
    </div>
  ) : null
  if (only) {
    return why || controls ? (
      <div className="flex flex-wrap items-center justify-end gap-2" data-testid={`deep-test-track-card-${part.kind}`}>
        {why}{controls}
      </div>
    ) : null
  }
  return (
    <div className="grid gap-2 rounded-lg border border-[color:var(--sep)] bg-[color:var(--bg)] p-3"
      data-testid={`deep-test-track-card-${part.kind}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <TrackPill track={part.kind} />
        <ReviewStatePill paused={paused} state={state} />
      </div>
      <div className="grid gap-1">
        <div className="flex items-baseline justify-between text-xs text-[color:var(--tx2)]">
          <span>
            {reason?.kind === 'noRules' || part.total === 0 ? words.reviewState(state, paused).label
              : part.kind === 'decepticon' && part.decepticonStage ? part.decepticonStage
                : t('review.progressCount', { done: words.number(part.done), total: words.number(part.total) })}
          </span>
          <span className="tabular-nums font-medium">{percent}%</span>
        </div>
        <ProgressBar label={words.track(part.kind).label} percent={percent} thin />
      </div>
      {why}
      <div className="flex flex-wrap items-center justify-end gap-2 text-xs text-[color:var(--tx3)]">
        {part.findings === undefined ? null : (
          <span className="mr-auto">{t('tracks.findingsCount', { count: part.findings })}</span>
        )}
        {controls}
      </div>
    </div>
  )
}

/** How far a review has come. Its tracks run side by side, and each is paused, carried on or stopped on its own. */
export const ReviewProgress = ({ busy = false, onControl, review }: {
  busy?: boolean
  onControl?: ReviewControl
  review: Review
}) => {
  const { t } = useTranslation('deepTest')
  const { t: common } = useTranslation('common')
  const words = useDeepTestWords()
  const [stopping, setStopping] = useState<ReviewPartKind | null>(null)
  const only = review.parts.length === 1
  const total = review.parts.reduce((sum, part) => sum + part.total, 0)
  const done = review.parts.reduce((sum, part) => sum + part.done, 0)
  const percent = Math.round(reviewProgress(review) * 100)

  return (
    <Card variant="section">
      <div className="grid gap-4" data-testid="deep-test-review-progress">
        {total > 0 ? (
          <div className="grid gap-1.5">
            <div className="flex items-baseline justify-between gap-3 text-sm">
              <span className="font-medium text-[color:var(--tx)]">{t('review.progress')}</span>
              <span className="tabular-nums text-[color:var(--tx2)]">
                {t('review.progressCount', { done: words.number(done), total: words.number(total) })} ({percent}%)
              </span>
            </div>
            <ProgressBar label={t('review.progress')} percent={percent} />
          </div>
        ) : null}
        {review.parts.length > 0 ? (
          <div className={`grid gap-3 ${only ? '' : 'md:grid-cols-3'}`} data-testid="deep-test-track-cards">
            {review.parts.map((part) => (
              <TrackProgress key={part.kind} busy={busy} onControl={onControl} onStop={setStopping} only={only}
                part={part} review={review} />
            ))}
          </div>
        ) : null}
        {review.state === 'preparing' || review.state === 'running' ? (
          <p className="text-sm text-[color:var(--tx2)]">{t('review.runningNote')}</p>
        ) : null}
      </div>
      <ConfirmDialog
        body={t('tracks.stop.text')}
        cancelLabel={common('cancel')}
        confirmLabel={t('tracks.control.cancel')}
        destructive
        onCancel={() => setStopping(null)}
        onConfirm={() => {
          if (stopping) onControl?.({ action: 'cancel', track: stopping })
          setStopping(null)
        }}
        open={stopping !== null}
        title={t(only ? 'tracks.stop.title' : 'tracks.stop.trackTitle', { track: stopping ? words.track(stopping).label : '' })}
      />
    </Card>
  )
}
