import { useTranslation } from 'react-i18next'

import { Card } from '../../shared/Card'
import { reviewProgress, type Review } from './deep-test-model'
import { useDeepTestWords } from './deep-test-words'

/**
 * How far a running review has got, as one bar over every kind of check the
 * engine runs. It answers the one question a person has while it runs: is it
 * moving, and how much is left. Which kind of check is ahead changes nothing
 * they would do, so the kinds are not told apart. Before the checks are
 * counted there is no bar, only the note.
 */
export const ReviewProgress = ({ review }: { review: Review }) => {
  const { t } = useTranslation('deepTest')
  const words = useDeepTestWords()
  const total = review.parts.reduce((sum, part) => sum + part.total, 0)
  const done = review.parts.reduce((sum, part) => sum + part.done, 0)
  const label = t('review.progress')
  return (
    <Card variant="section">
      <div className="grid gap-4" data-testid="deep-test-review-progress">
        {total > 0 ? (
          <div className="grid gap-1.5">
            <div className="flex items-baseline justify-between gap-3 text-sm">
              <span className="font-medium text-[color:var(--tx)]">{label}</span>
              <span className="tabular-nums text-[color:var(--tx2)]">
                {t('review.progressCount', { done: words.number(done), total: words.number(total) })}
              </span>
            </div>
            <div aria-label={label} aria-valuemax={total} aria-valuemin={0} aria-valuenow={done}
              className="h-2 w-full overflow-hidden rounded-full bg-[color:var(--overlay)]" role="progressbar">
              <div className="h-full rounded-full bg-[color:var(--accent)] transition-[width] duration-300"
                style={{ width: `${Math.round(reviewProgress(review) * 100)}%` }} />
            </div>
          </div>
        ) : null}
        <p className="text-sm text-[color:var(--tx2)]">{t('review.runningNote')}</p>
      </div>
    </Card>
  )
}
