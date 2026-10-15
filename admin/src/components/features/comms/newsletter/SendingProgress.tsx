import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import type { NewsletterCampaignCounts, NewsletterCampaignSummary } from '@nessie/schemas'

import { Notice } from '../../../primitives/Notice'
import { ProgressLine } from './AudiencePanel'
import { formatCount, formatHour } from './newsletter-format'
import { EMAIL_ADDRESSES_PATH, sendingShare } from './newsletter-model'

/**
 * A campaign that is going out: how far it has got, and, when it has stopped
 * for now, why and when it carries on by itself. A pause is the worker's own
 * doing — the mail provider asked for one, or the mailbox could not be
 * reached — so the only thing a person may need is the door to the mailbox.
 * The numbers people care about come once it has all gone; until then their
 * zeros would read as a disaster.
 */
export const SendingProgress = ({ counts, paused }: {
  counts: NewsletterCampaignCounts
  paused: NewsletterCampaignSummary['paused']
}) => {
  const { i18n, t } = useTranslation('commsNewsletter')
  const locale = i18n.language
  const label = t('status.sentSoFar', {
    sent: formatCount(counts.sent, locale), total: formatCount(counts.recipients, locale),
  })
  return (
    <div className="grid gap-4">
      <div className="grid gap-2" role="status">
        <p className="text-sm text-[color:var(--tx)]">{label}</p>
        <ProgressLine label={label} share={sendingShare(counts)} />
      </div>
      {paused ? (
        <Notice role="status" tone="warning">
          {t(`report.paused.${paused.reason}`, { when: formatHour(paused.until, locale) })}
          {paused.reason === 'senderUnavailable' ? (
            <>
              {' '}
              <Link className="underline" to={EMAIL_ADDRESSES_PATH}>{t('setup.noSenderLink')}</Link>
            </>
          ) : null}
        </Notice>
      ) : null}
      {counts.failed > 0 ? (
        <p className="text-sm text-[color:var(--danger-text)]">{t('report.failedSoFar', { count: counts.failed })}</p>
      ) : null}
      <p className="text-sm text-[color:var(--tx2)]">{t('report.goingOut')}</p>
    </div>
  )
}
