import { useTranslation } from 'react-i18next'

import { Button } from '../../primitives/Button'
import { Card } from '../../shared/Card'
import { partProgress, reviewProgress, trackReason, type Review, type ReviewPartKind } from '../../../lib/deep-test-model'
import { ReviewStatePill, TrackPill, useDeepTestWords } from './deep-test-words'

type ReviewProgressProps = {
  busy?: boolean
  onControl?: (input: { action: 'cancel' | 'pause' | 'resume' | 'retry-blocked'; track?: ReviewPartKind }) => void
  review: Review
}

/**
 * Parallel per-track progress for a multi-track review (Security review, Decepticon, Architecture).
 * Each selected track updates independently over WebSocket and can be controlled individually or together.
 */
export const ReviewProgress = ({ busy = false, onControl, review }: ReviewProgressProps) => {
  const { t } = useTranslation('deepTest')
  const words = useDeepTestWords()
  const total = review.parts.reduce((sum, part) => sum + part.total, 0)
  const done = review.parts.reduce((sum, part) => sum + part.done, 0)
  const label = t('review.progress')
  const overallPct = Math.round(reviewProgress(review) * 100)

  return (
    <Card variant="section">
      <div className="grid gap-4" data-testid="deep-test-review-progress">
        {/* With one track its own card says the same. */}
        {total > 0 && review.parts.length > 1 ? (
          <div className="grid gap-1.5">
            <div className="flex items-baseline justify-between gap-3 text-sm">
              <span className="font-medium text-[color:var(--tx)]">{label}</span>
              <span className="tabular-nums text-[color:var(--tx2)]">
                {t('review.progressCount', { done: words.number(done), total: words.number(total) })} ({overallPct}%)
              </span>
            </div>
            <div
              aria-label={label}
              aria-valuemax={total}
              aria-valuemin={0}
              aria-valuenow={done}
              className="h-2 w-full overflow-hidden rounded-full bg-[color:var(--overlay)]"
              role="progressbar"
            >
              <div
                className="h-full rounded-full bg-[color:var(--accent)] transition-[width] duration-300"
                style={{ width: `${overallPct}%` }}
              />
            </div>
          </div>
        ) : null}

        {review.parts.length > 0 ? (
          <div className={`grid gap-3 ${review.parts.length > 1 ? 'md:grid-cols-3' : ''}`} data-testid="deep-test-track-cards">
            {review.parts.map((part) => {
              const pct = Math.round(partProgress(part) * 100)
              const trackState = part.state ?? review.state
              const paused = part.state ? part.paused === true : review.paused === true
              const canPause = trackState === 'running'
              // DeepTest can only try a failed track again when it is Decepticon's.
              const canRetry = trackState === 'stuck' || (trackState === 'failed' && part.kind === 'decepticon')
              const canCancel = paused || trackState === 'preparing' || trackState === 'running' || trackState === 'stuck'
              const reason = trackReason(part, trackState)

              return (
                <div
                  key={part.kind}
                  className="grid gap-2 rounded-lg border border-[color:var(--sep)] bg-[color:var(--bg)] p-3"
                  data-testid={`deep-test-track-card-${part.kind}`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <TrackPill track={part.kind} />
                    <ReviewStatePill paused={paused} state={trackState} />
                  </div>
                  <div className="grid gap-1">
                    <div className="flex items-baseline justify-between text-xs text-[color:var(--tx2)]">
                      <span>
                        {reason?.kind === 'noRules' || part.total === 0
                          ? words.reviewState(trackState, paused).label
                          : part.kind === 'decepticon' && part.decepticonStage
                            ? part.decepticonStage
                            : t('review.progressCount', {
                                done: words.number(part.done),
                                total: words.number(part.total),
                              })}
                      </span>
                      <span className="tabular-nums font-medium">{pct}%</span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-[color:var(--overlay)]">
                      <div
                        className="h-full rounded-full bg-[color:var(--accent)] transition-[width] duration-300"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[color:var(--tx3)]">
                    <span>
                      {t('tracks.findingsCount', { count: part.findings ?? 0 })}
                    </span>
                    {onControl && review.jobId ? (
                      <div className="flex flex-wrap gap-1.5">
                        {canPause ? (
                          <Button compact disabled={busy} onClick={() => onControl({ action: 'pause', track: part.kind })}>
                            {t('tracks.control.pause')}
                          </Button>
                        ) : null}
                        {paused ? (
                          <Button compact disabled={busy} onClick={() => onControl({ action: 'resume', track: part.kind })}>
                            {t('tracks.control.resume')}
                          </Button>
                        ) : null}
                        {canRetry ? (
                          <Button compact disabled={busy} onClick={() => onControl({ action: 'retry-blocked', track: part.kind })}>
                            {t('tracks.control.retry')}
                          </Button>
                        ) : null}
                        {canCancel ? (
                          <Button compact disabled={busy} onClick={() => onControl({ action: 'cancel', track: part.kind })}>
                            {t('tracks.control.cancel')}
                          </Button>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                  {reason ? (
                    <p className="text-xs text-[color:var(--tx3)]">
                      {reason.kind === 'noRules' ? t('tracks.reason.noRules')
                        : reason.kind === 'unfinished' ? t('tracks.reason.unfinished', { count: reason.count })
                          : reason.text}
                    </p>
                  ) : null}
                </div>
              )
            })}
          </div>
        ) : null}

        {review.state === 'preparing' || review.state === 'running' ? (
          <p className="text-sm text-[color:var(--tx2)]">{t('review.runningNote')}</p>
        ) : null}
      </div>
    </Card>
  )
}
