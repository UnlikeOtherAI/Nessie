import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { NEWSLETTER_LIMITS, type NewsletterResendAudience } from '@nessie/schemas'

import {
  useResendNewsletterCampaign,
  useSendNewsletterCampaign,
} from '../../../../facades/comms-newsletter/hooks'
import { Checkbox } from '../../../primitives/Checkbox'
import { Input } from '../../../shared/FormControls'
import { FormDialog } from '../../../shared/FormDialog'
import { FormField } from '../../../shared/FormField'
import { AudiencePanel, SkippedList, readyAudience } from './AudiencePanel'
import { newsletterErrorCode, useNewsletterRefusal } from './newsletter-errors'
import { resendCount, skippedTotal } from './newsletter-model'
import { useAudience } from './useAudience'
import { useSendLanguage } from './useSendLanguage'

/**
 * The resend once it exists: its own audience is worked out like any
 * campaign's, and then it is sent. Leaving here sends nothing — the resend is
 * an ordinary draft in the list, and the dialog says so.
 */
const SendResend = ({ draft, onClose, onSent }: {
  draft: { id: string; subject: string }
  onClose: () => void
  onSent: (id: string) => void
}) => {
  const { t } = useTranslation('commsNewsletter')
  const refusal = useNewsletterRefusal()
  const language = useSendLanguage()
  const { changed, reread, retry, state } = useAudience(draft.id)
  const send = useSendNewsletterCampaign()
  const [error, setError] = useState('')
  const audience = readyAudience(state)
  const count = audience?.recipients ?? 0
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (count === 0) return
    setError('')
    send.mutateAsync({ id: draft.id, language }).then(() => onSent(draft.id)).catch((failure: unknown) => {
      if (newsletterErrorCode(failure) === 'NEWSLETTER_AUDIENCE_NOT_READY') reread()
      else setError(refusal(failure, t('send.failed')))
    })
  }
  return (
    <FormDialog
      cancelLabel={t('resend.keepDraft')}
      description={t('resend.lead')}
      error={error || null}
      onClose={onClose}
      onSubmit={submit}
      open
      pending={send.isPending}
      size="lg"
      submitDisabled={count === 0}
      submitLabel={count > 0 ? t('resend.confirm', { count }) : t('resend.send')}
      title={t('resend.title')}
    >
      <AudiencePanel changed={changed} onRetry={retry} state={state} />
      {audience && count > 0 ? (
        <p className="text-sm text-[color:var(--tx)]">{t('send.bodyResend', { count, subject: draft.subject })}</p>
      ) : null}
      {audience ? (
        <SkippedList lead={t('skipped.leadResend', { count: skippedTotal(audience.skipped) })} skipped={audience.skipped} />
      ) : null}
      <p className="text-sm text-[color:var(--tx2)]">
        {audience && count > 0 ? `${t('send.irreversible')} ` : ''}{t('resend.keptAsDraft')}
      </p>
    </FormDialog>
  )
}

/**
 * Resend: to the people who joined the list after the send and never got it,
 * and to the people who got it and did not open — both ticked, since both
 * missed it, and nobody who opened it is ever in it. The subject is prefilled
 * as "In case you missed it: …", which opens better than the same line twice.
 * Continue makes the resend, a campaign of its own; who it really reaches is
 * then worked out before anything goes.
 */
export const ResendDialog = ({ audience, campaign, listName, onClose, onSent }: {
  /** How many each choice would reach, counted on the server without reading the CRM. */
  audience: NewsletterResendAudience
  campaign: { id: string; subject: string }
  listName: string
  onClose: () => void
  onSent: (id: string) => void
}) => {
  const { t } = useTranslation('commsNewsletter')
  const refusal = useNewsletterRefusal()
  const resend = useResendNewsletterCampaign()
  const [choice, setChoice] = useState({ newPeople: audience.newPeople > 0, unopened: audience.unopened > 0 })
  const [subject, setSubject] = useState(() =>
    t('resend.subjectPrefill', { subject: campaign.subject }).slice(0, NEWSLETTER_LIMITS.subjectCharacters))
  const [draft, setDraft] = useState<{ id: string; subject: string } | null>(null)
  const [error, setError] = useState('')
  const count = resendCount(audience, choice)
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (count === 0) return
    setError('')
    resend.mutateAsync({ ...choice, id: campaign.id, subject: subject.trim() || campaign.subject })
      .then((made) => setDraft({ id: made.id, subject: made.subject }))
      .catch((failure: unknown) => setError(refusal(failure, t('resend.failed'))))
  }
  if (draft) return <SendResend draft={draft} onClose={onClose} onSent={onSent} />
  return (
    <FormDialog
      cancelLabel={t('actions.cancel')}
      description={t('resend.lead')}
      error={error || null}
      onClose={onClose}
      onSubmit={submit}
      open
      pending={resend.isPending}
      size="lg"
      submitDisabled={count === 0}
      submitLabel={t('resend.continue')}
      title={t('resend.title')}
    >
      <div className="grid gap-2">
        <Checkbox
          checked={choice.newPeople}
          description={t('resend.newPeopleHelp')}
          disabled={audience.newPeople === 0}
          label={t('resend.newPeople', { count: audience.newPeople, list: listName })}
          onChange={(newPeople) => setChoice((previous) => ({ ...previous, newPeople }))}
          target="row"
        />
        <Checkbox
          checked={choice.unopened}
          description={t('resend.unopenedHelp')}
          disabled={audience.unopened === 0}
          label={t('resend.unopened', { count: audience.unopened })}
          onChange={(unopened) => setChoice((previous) => ({ ...previous, unopened }))}
          target="row"
        />
      </div>
      <FormField help={t('resend.subjectHelp')} label={t('resend.subject')}>
        <Input maxLength={NEWSLETTER_LIMITS.subjectCharacters} onChange={(event) => setSubject(event.target.value)}
          value={subject} />
      </FormField>
    </FormDialog>
  )
}
