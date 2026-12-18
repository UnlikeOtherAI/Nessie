import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'

import {
  useScheduleNewsletterCampaign,
  useSendNewsletterCampaign,
} from '../../../../facades/comms-newsletter/hooks'
import { Input } from '../../../shared/FormControls'
import { FormDialog } from '../../../shared/FormDialog'
import { FormField } from '../../../shared/FormField'
import { AudiencePanel, SkippedList, readyAudience } from './AudiencePanel'
import { newsletterErrorCode, useNewsletterRefusal } from './newsletter-errors'
import { formatMoment, fromLocalInput, localTimeZone, toLocalInput } from '../../../../lib/local-datetime'
import { skippedTotal } from './newsletter-model'
import { useAudience } from './useAudience'
import { useSendLanguage } from './useSendLanguage'

/** What the two dialogs need to know of the campaign they send. */
export type SendSubject = {
  id: string
  listName: string | null
  resend: boolean
  subject: string
}

/** Send now after resolving exact recipient counts from the CRM. */
export const SendDialog = ({ campaign, onClose, onSent }: {
  campaign: SendSubject
  onClose: () => void
  onSent: () => void
}) => {
  const { t } = useTranslation('commsNewsletter')
  const refusal = useNewsletterRefusal()
  const language = useSendLanguage()
  const { changed, reread, retry, state } = useAudience(campaign.id)
  const send = useSendNewsletterCampaign()
  const [error, setError] = useState('')
  const audience = readyAudience(state)
  const count = audience?.recipients ?? 0
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (count === 0) return
    setError('')
    send.mutateAsync({ id: campaign.id, language }).then(onSent).catch((failure: unknown) => {
      if (newsletterErrorCode(failure) === 'NEWSLETTER_AUDIENCE_NOT_READY') reread()
      else setError(refusal(failure, t('send.failed')))
    })
  }
  return (
    <FormDialog
      cancelLabel={t('actions.cancel')}
      error={error || null}
      onClose={onClose}
      onSubmit={submit}
      open
      pending={send.isPending}
      submitDisabled={count === 0}
      submitLabel={count > 0 ? t('send.confirm', { count }) : t('setup.send')}
      title={t('send.title')}
    >
      <AudiencePanel changed={changed} onRetry={retry} state={state} />
      {audience && count > 0 ? (
        <p className="text-sm text-[color:var(--tx)]">
          {campaign.resend
            ? t('send.bodyResend', { count, subject: campaign.subject })
            : t('send.body', { count, list: campaign.listName ?? '', subject: campaign.subject })}
        </p>
      ) : null}
      {audience ? (
        <SkippedList lead={t('skipped.lead', { count: skippedTotal(audience.skipped) })} skipped={audience.skipped} />
      ) : null}
      {audience && count > 0 ? <p className="text-sm text-[color:var(--tx2)]">{t('send.irreversible')}</p> : null}
    </FormDialog>
  )
}

/** Schedule one moment in the person's own time zone. */
export const ScheduleDialog = ({ campaign, now, onClose, onScheduled, usualHour }: {
  campaign: SendSubject
  now: number
  onClose: () => void
  onScheduled: () => void
  usualHour: string | null
}) => {
  const { i18n, t } = useTranslation('commsNewsletter')
  const refusal = useNewsletterRefusal()
  const language = useSendLanguage()
  const { changed, reread, retry, state } = useAudience(campaign.id)
  const schedule = useScheduleNewsletterCampaign()
  const [value, setValue] = useState(() => toLocalInput(new Date(now + 86_400_000).toISOString()))
  const [error, setError] = useState('')
  const audience = readyAudience(state)
  const count = audience?.recipients ?? 0
  const iso = fromLocalInput(value)
  const inFuture = iso !== null && new Date(iso).getTime() > now
  const help = [t('schedule.help', { zone: localTimeZone() }), usualHour ? t('schedule.usual', { time: usualHour }) : '']
    .filter(Boolean).join(' ')
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!iso || !inFuture || count === 0) return
    setError('')
    schedule.mutateAsync({ at: iso, id: campaign.id, language }).then(onScheduled).catch((failure: unknown) => {
      if (newsletterErrorCode(failure) === 'NEWSLETTER_AUDIENCE_NOT_READY') reread()
      else setError(refusal(failure, t('schedule.failed')))
    })
  }
  return (
    <FormDialog
      cancelLabel={t('actions.cancel')}
      error={error || null}
      onClose={onClose}
      onSubmit={submit}
      open
      pending={schedule.isPending}
      submitDisabled={!inFuture || count === 0}
      submitLabel={t('schedule.confirm')}
      title={t('schedule.title')}
    >
      <FormField error={value && !inFuture ? t('schedule.past') : undefined} help={help} label={t('schedule.when')}>
        <Input onChange={(event) => setValue(event.target.value)} type="datetime-local" value={value} />
      </FormField>
      <AudiencePanel changed={changed} onRetry={retry} state={state} />
      {audience && count > 0 ? (
        <div className="grid gap-1 text-sm">
          {iso && inFuture ? (
            <p className="text-[color:var(--tx)]">
              {campaign.resend
                ? t('schedule.summaryResend', { count, when: formatMoment(iso, i18n.language) })
                : t('schedule.summary', { count, list: campaign.listName ?? '', when: formatMoment(iso, i18n.language) })}
            </p>
          ) : null}
          <p className="text-[color:var(--tx2)]">{t('schedule.fixedNow')}</p>
        </div>
      ) : null}
      {audience ? (
        <SkippedList lead={t('skipped.lead', { count: skippedTotal(audience.skipped) })} skipped={audience.skipped} />
      ) : null}
    </FormDialog>
  )
}
