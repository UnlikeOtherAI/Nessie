import { useTranslation } from 'react-i18next'
import type { NewsletterAudience, NewsletterSkipped } from '@nessie/schemas'

import { formatCount } from './newsletter-format'
import { useNewsletterRefusal } from './newsletter-errors'
import { rate, skippedReasons, skippedTotal } from './newsletter-model'
import type { AudienceState } from './useAudience'

/** How far something countable has got: a thin bar under the sentence that says the numbers. */
export const ProgressLine = ({ label, share }: { label: string; share: number }) => (
  <div
    aria-label={label}
    aria-valuemax={100}
    aria-valuemin={0}
    aria-valuenow={Math.round(share * 100)}
    className="h-1.5 w-full overflow-hidden rounded-full bg-[color:var(--overlay)]"
    role="progressbar"
  >
    <div className="h-full rounded-full bg-[color:var(--accent)]" style={{ width: `${Math.round(share * 100)}%` }} />
  </div>
)

/**
 * Who on the list is left out, and why, one line a reason. It is shown before
 * a send is confirmed and once on its report, because "1,812 of 1,840" is a
 * question until the 28 are accounted for.
 */
export const SkippedList = ({ lead, skipped }: { lead: string; skipped: NewsletterSkipped }) => {
  const { t } = useTranslation('commsNewsletter')
  const reasons = skippedReasons(skipped)
  if (reasons.length === 0) return null
  return (
    <div className="grid gap-1 text-sm text-[color:var(--tx2)]">
      <p>{lead}</p>
      <ul className="grid list-disc gap-0.5 pl-5">
        {reasons.map(({ count, reason }) => <li key={reason}>{t(`skipped.${reason}`, { count })}</li>)}
      </ul>
    </div>
  )
}

/**
 * The step before a send is confirmed: the list being read, with how far, and
 * then nothing — the caller says who gets it in its own sentence. A read that
 * failed says so and offers the one way on; one the CRM refused names the
 * CRM, and counts nobody as left out for it. Nobody to send to is said
 * plainly. After a send was refused because the list moved since it was read,
 * the panel says why it is reading again.
 */
export const AudiencePanel = ({ changed = false, onRetry, state }: {
  changed?: boolean
  onRetry: () => void
  state: AudienceState
}) => {
  const { t } = useTranslation('commsNewsletter')
  return (
    <>
      {changed ? <p className="text-sm text-[color:var(--tx2)]">{t('audience.changed')}</p> : null}
      <AudienceStep onRetry={onRetry} state={state} />
    </>
  )
}

const AudienceStep = ({ onRetry, state }: { onRetry: () => void; state: AudienceState }) => {
  const { i18n, t } = useTranslation('commsNewsletter')
  const refusal = useNewsletterRefusal()
  const locale = i18n.language
  if (state.phase === 'failed') {
    return (
      <p className="text-sm text-[color:var(--danger-text)]" role="alert">
        {refusal(state.error, t('audience.failed'))}{' '}
        <button className="underline" onClick={onRetry} type="button">{t('actions.retry')}</button>
      </p>
    )
  }
  if (state.phase === 'resolving') {
    const { audience } = state
    const label = audience
      ? t('audience.reading', { looked: formatCount(audience.looked, locale), total: formatCount(audience.total, locale) })
      : t('audience.starting')
    return (
      <div className="grid gap-2" role="status">
        <p className="text-sm text-[color:var(--tx2)]">{label}</p>
        <ProgressLine label={label} share={audience ? rate(audience.looked, audience.total) : 0} />
      </div>
    )
  }
  if (state.audience.recipients > 0) return null
  return (
    <p className="text-sm text-[color:var(--tx)]" role="status">
      {t(skippedTotal(state.audience.skipped) > 0 ? 'audience.nobodyLeft' : 'audience.nobodyOnList')}
    </p>
  )
}

/** The audience once it is known, or null while it is being read or could not be. */
export const readyAudience = (state: AudienceState): NewsletterAudience | null =>
  (state.phase === 'ready' ? state.audience : null)
