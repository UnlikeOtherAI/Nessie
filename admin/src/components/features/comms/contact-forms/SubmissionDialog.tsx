import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ContactForm, ContactFormSubmission, ContactFormValue, NewsletterRecordRef } from '@nessie/schemas'

import { useDeleteSubmission, useMarkSubmissionRead } from '../../../../facades/comms-contact-forms/hooks'
import { Pill } from '../../../primitives/Pill'
import { Dialog } from '../../../shared/Dialog'
import { FormActions, FormError } from '../../../shared/FormActions'
import { formatMoment } from '../newsletter/newsletter-format'
import { PublicFormLocationCredit, PublicFormLocationText } from '../public-forms/PublicFormLocation'
import { useContactFormRefusal } from './contact-form-errors'

export const MARKETING_TONE = { confirmed: 'success', lapsed: 'muted', none: 'muted', pending: 'warning' } as const

/** What a field's answer reads as: the chosen options by their labels, a tick as yes, nothing as a dash. */
export const answerText = (
  form: ContactForm, tag: string, value: ContactFormValue | undefined, yes: string,
): string => {
  const field = form.fields.find((row) => row.tag === tag)
  const values = value === undefined ? [] : Array.isArray(value) ? value : [value]
  if (values.length === 0 || values.every((entry) => entry === '')) return '—'
  if (field && (field.kind === 'checkbox' || field.kind === 'consent')) return yes
  return values.map((entry) => field?.options.find((option) => option.value === entry)?.label ?? entry).join(', ')
}

/**
 * One message, every answer in the form's order, opened by a person of the
 * team; opening it marks it read for everyone. Reply writes to the person
 * from the reader's own mail app; the record is opened when the CRM holds it.
 */
export const SubmissionDialog = ({ form, onClose, onOpenRecord, submission }: {
  form: ContactForm
  onClose: () => void
  onOpenRecord: (record: NewsletterRecordRef) => void
  submission: ContactFormSubmission
}) => {
  const { i18n, t } = useTranslation('contactForms')
  const refusal = useContactFormRefusal()
  const markRead = useMarkSubmissionRead()
  const remove = useDeleteSubmission()
  const [error, setError] = useState('')
  const [confirming, setConfirming] = useState(false)
  const unread = submission.readAt === null
  const submissionId = submission.id
  const { mutate } = markRead
  useEffect(() => {
    if (unread) mutate({ formId: form.id, submissionId })
  }, [form.id, mutate, submissionId, unread])
  const name = submission.name || submission.email
  const reply = `mailto:${encodeURIComponent(submission.email)}?subject=${encodeURIComponent(`Re: ${form.title}`)}`
  const drop = () => {
    setError('')
    remove.mutate({ formId: form.id, submissionId }, {
      onError: (failure) => setError(refusal(failure, t('submissions.removeFailed'))),
      onSuccess: onClose,
    })
  }
  return (
    <Dialog
      description={t('submissions.dialog.lead', { when: formatMoment(submission.createdAt, i18n.language) })}
      dismissDisabled={remove.isPending}
      footer={(
        <FormActions>
          {confirming ? (
            <>
              <span className="mr-auto text-sm text-[color:var(--tx2)]">{t('submissions.dialog.removeAsk')}</span>
              <button className="admin-button admin-button-secondary" disabled={remove.isPending}
                onClick={() => { setConfirming(false); setError('') }} type="button">
                {t('actions.cancel')}
              </button>
              <button className="admin-button admin-button-danger" disabled={remove.isPending} onClick={drop} type="button">
                {t('submissions.dialog.remove')}
              </button>
            </>
          ) : (
            <>
              <button className="admin-button admin-button-secondary mr-auto" onClick={() => setConfirming(true)} type="button">
                {t('submissions.dialog.remove')}
              </button>
              {submission.record ? (
                <button className="admin-button admin-button-secondary" type="button"
                  onClick={() => { if (submission.record) onOpenRecord(submission.record) }}>
                  {t('submissions.dialog.openRecord')}
                </button>
              ) : null}
              <a className="admin-button admin-button-primary" href={reply}>{t('submissions.dialog.reply')}</a>
            </>
          )}
        </FormActions>
      )}
      onClose={onClose}
      open
      title={name}
    >
      <div className="grid gap-4 pt-2">
        <div className="flex flex-wrap items-center gap-2 text-sm text-[color:var(--tx2)]">
          <span>{submission.email}</span>
          {submission.marketing === 'none' ? null : (
            <Pill height="control" radius="chip" tone={MARKETING_TONE[submission.marketing]}>
              {t(`submissions.marketing.${submission.marketing}`)}
            </Pill>
          )}
          {submission.flags.map((flag) => (
            <span className="text-xs text-[color:var(--warning-text)]" key={flag}>{t(`submissions.flags.${flag}`)}</span>
          ))}
        </div>
        <dl className="grid gap-3">
          {form.fields.filter((field) => field.kind !== 'email').map((field) => (
            <div className="grid gap-1" key={field.tag}>
              <dt className="text-xs font-semibold text-[color:var(--tx3)]">{field.label}</dt>
              <dd className="whitespace-pre-wrap break-words text-sm text-[color:var(--tx)]">
                {answerText(form, field.tag, submission.values[field.tag], t('submissions.yes'))}
              </dd>
            </div>
          ))}
        </dl>
        <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-[color:var(--tx3)]">
          <span>
            {submission.pageOrigin ? t('submissions.from.site', { origin: submission.pageOrigin })
              : t(`submissions.from.${submission.source}`)}
          </span>
          <PublicFormLocationText location={submission.location} />
          <PublicFormLocationCredit locations={[submission.location]} />
        </div>
        <FormError>{error}</FormError>
      </div>
    </Dialog>
  )
}
