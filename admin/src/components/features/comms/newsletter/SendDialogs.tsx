import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'

import {
  useScheduleNewsletterCampaign,
  useSendNewsletterCampaign,
} from '../../../../facades/comms-newsletter/hooks'
import { Dialog } from '../../../shared/Dialog'
import { FormError } from '../../../shared/FormActions'
import { Input } from '../../../shared/FormControls'
import { FormField } from '../../../shared/FormField'
import { AudiencePanel, SkippedList, readyAudience } from './AudiencePanel'
import { DialogButtons } from './CampaignDialogs'
import { formatMoment, fromLocalInput, localTimeZone, toLocalInput } from './newsletter-format'
import { newsletterErrorCode, useNewsletterRefusal } from './newsletter-errors'
import { skippedTotal } from './newsletter-model'
import { useAudience } from './useAudience'
import { useSendLanguage } from './useSendLanguage'

/** What the two dialogs need to know of the campaign they send. */
export type SendSubject = {
  id: string
  /** Null for a campaign with no list, which cannot be sent and never reaches here. */
  listName: string | null
  /** A resend goes to the people its original missed, not to the list. */
  resend: boolean
  subject: string
}

/**
 * Send now. Who gets it is worked out first — the list is read from the CRM
 * as the person sending — and the button stays shut until the answer is in:
 * the exact number, and the people left out with why. A send cannot be taken
 * back, so nothing here is a guess.
 */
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
      // The list moved under the dialog, or somebody else read it since: the count on the button is no longer
      // the truth, so the dialog reads it again rather than stopping.
      if (newsletterErrorCode(failure) === 'NEWSLETTER_AUDIENCE_NOT_READY') reread()
      else setError(refusal(failure, t('send.failed')))
    })
  }
  return (
    <Dialog dismissDisabled={send.isPending} onClose={onClose} open title={t('send.title')}>
      <form className="grid gap-4 pt-3" onSubmit={submit}>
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
        <FormError>{error}</FormError>
        <DialogButtons
          disabled={count === 0}
          label={count > 0 ? t('send.confirm', { count }) : t('setup.send')}
          onClose={onClose}
          pending={send.isPending}
        />
      </form>
    </Dialog>
  )
}

/**
 * Schedule: one moment, in the person's own time zone (named, since a team
 * can span two), with the hour their past letters went out as a hint. Who
 * gets it is fixed now, by the person scheduling, and the dialog says so:
 * somebody who joins the list before it goes out is not in it.
 */
export const ScheduleDialog = ({ campaign, now, onClose, onScheduled, usualHour }: {
  campaign: SendSubject
  now: number
  onClose: () => void
  onScheduled: () => void
  /** "08:30": when most past campaigns went out; nothing before the first. */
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
    <Dialog dismissDisabled={schedule.isPending} onClose={onClose} open title={t('schedule.title')}>
      <form className="grid gap-4 pt-3" onSubmit={submit}>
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
        <FormError>{error}</FormError>
        <DialogButtons disabled={!inFuture || count === 0} label={t('schedule.confirm')} onClose={onClose}
          pending={schedule.isPending} />
      </form>
    </Dialog>
  )
}
