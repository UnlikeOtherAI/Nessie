import { ApiClientError } from '@nessie/client-core'
import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type { NewsletterCampaign, NewsletterSendAuthorization } from '@nessie/schemas'
import { useResumeNewsletter } from '../../../../facades/comms-newsletter/send-authorization'
import { Dialog } from '../../../shared/Dialog'
import { FormError } from '../../../shared/FormActions'
import { DialogButtons } from './CampaignDialogs'

/** The remaining frozen send is confirmed here; sent and uncertain deliveries are never retried. */
export const ResumeDialog = ({ campaign, authorization, onClose }: {
  campaign: NewsletterCampaign; authorization: NewsletterSendAuthorization; onClose: () => void
}) => {
  const { t } = useTranslation('commsNewsletter')
  const resume = useResumeNewsletter()
  const [error, setError] = useState('')
  const submit = (event: FormEvent) => {
    event.preventDefault()
    setError('')
    if (!campaign.sender) return
    resume.mutateAsync({ id: campaign.id, expectedEpochId: authorization.epochId,
      senderConnectionId: campaign.sender.connectionId, senderAddress: campaign.sender.address,
      contentRevision: authorization.contentRevision }).then(onClose).catch((failure: unknown) => {
      const details: unknown = failure instanceof ApiClientError ? failure.details : null
      const expired = details && typeof details === 'object' && 'resumeReviewExpired' in details
        && details.resumeReviewExpired === true
      setError(t(expired ? 'resume.expired' : 'resume.failed'))
    })
  }
  return <Dialog dismissDisabled={resume.isPending} onClose={onClose} open title={t('resume.title')}>
    <form className="grid gap-4 pt-3" onSubmit={submit}>
      <p className="text-sm">{t('resume.confirmation', { count: authorization.pendingRecipients })}</p>
      <dl className="grid gap-2 text-sm">
        <div><dt className="text-[color:var(--tx2)]">{t('resume.email')}</dt><dd>{campaign.subject}</dd></div>
        <div><dt className="text-[color:var(--tx2)]">{t('resume.sender')}</dt>
          <dd className="break-words">{campaign.sender?.address ?? t('resume.senderUnavailable')}</dd></div>
      </dl>
      <p className="text-sm text-[color:var(--tx2)]">{t('resume.history')}</p>
      {resume.isPending ? <p role="status" className="text-sm">{t('resume.checking')}</p> : null}
      <FormError>{error}</FormError>
      <DialogButtons disabled={!campaign.sender || authorization.status !== 'required'
        || !authorization.pendingRecipients || authorization.deliveryInProgress}
        label={t('resume.confirm')} onClose={onClose} pending={resume.isPending} />
    </form>
  </Dialog>
}
