import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import type { NewsletterCampaign, NewsletterCampaignCounts, NewsletterCampaignSummary, NewsletterSendAuthorization } from '@nessie/schemas'

import { ResumeDialog } from './ResumeDialog'
import { Notice } from '../../../primitives/Notice'
import { ProgressLine } from './AudiencePanel'
import { formatCount, formatHour } from './newsletter-format'
import { EMAIL_ADDRESSES_PATH, sendingShare } from './newsletter-model'

/**
 * A campaign that is going out: how far it has got, and, when it has stopped
 * for now, why. Transport pauses recover through the existing mailbox path;
 * withdrawn permission asks a current person to confirm the remaining send.
 * The numbers people care about come once it has all gone; until then their
 * zeros would read as a disaster.
 */
export const SendingProgress = ({ authorization, campaign, counts, paused }: {
  authorization: { data?: NewsletterSendAuthorization; isError: boolean; refetch: () => unknown }
  campaign: NewsletterCampaign
  counts: NewsletterCampaignCounts
  paused: NewsletterCampaignSummary['paused']
}) => {
  const { i18n, t } = useTranslation('commsNewsletter')
  const locale = i18n.language
  const [resuming, setResuming] = useState(false)
  useEffect(() => {
    if (authorization.data?.status === 'active') setResuming(false)
  }, [authorization.data?.status])
  const held = authorization.isError || !authorization.data || authorization.data.status !== 'active'
  const label = t('status.sentSoFar', {
    sent: formatCount(counts.sent, locale), total: formatCount(counts.recipients, locale),
  })
  return (
    <div className="grid gap-4">
      <div className="grid gap-2" role="status">
        <p className="text-sm text-[color:var(--tx)]">{label}</p>
        <ProgressLine label={label} share={sendingShare(counts)} />
      </div>
      {held ? <Notice role="status" tone="warning">
        <p>{t(authorization.isError ? 'resume.statusUnavailable'
          : !authorization.data ? 'resume.loading'
            : authorization.data.status === 'required' ? 'resume.required' : 'resume.unavailable')}</p>
        {authorization.data?.status === 'required' ? <div className="mt-3">
          <button className="admin-button admin-button-primary" type="button" disabled={authorization.data.deliveryInProgress || !authorization.data.pendingRecipients}
            onClick={() => setResuming(true)}>{t('resume.action')}</button>
          {authorization.data.deliveryInProgress ? <p className="mt-2">{t('resume.finishing')}</p> : null}
        </div> : null}
        {authorization.isError ? <button className="admin-button admin-button-secondary" type="button" onClick={() => { void authorization.refetch() }}>{t('resume.retry')}</button> : null}
      </Notice> : null}
      {!held && paused ? (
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
      {!held ? <p className="text-sm text-[color:var(--tx2)]">{t('report.goingOut')}</p> : null}
      {resuming && authorization.data ? <ResumeDialog campaign={campaign} authorization={authorization.data}
        onClose={() => setResuming(false)} /> : null}
    </div>
  )
}
