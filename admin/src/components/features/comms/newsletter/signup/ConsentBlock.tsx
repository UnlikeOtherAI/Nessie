import { useId, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type { NewsletterConsent, NewsletterConsentState } from '@nessie/schemas'

import { useUpdateNewsletterConsent } from '../../../../../facades/comms-newsletter/signup-hooks'
import { Pill, type PillTone } from '../../../../primitives/Pill'
import { ConfirmDialog } from '../../../../shared/ConfirmDialog'
import { Dialog } from '../../../../shared/Dialog'
import { FormActions, FormError } from '../../../../shared/FormActions'
import { Textarea } from '../../../../shared/FormControls'
import { FormField } from '../../../../shared/FormField'
import { formatDay } from '../newsletter-format'
import { useNewsletterRefusal } from '../newsletter-errors'

const TONE: Record<NewsletterConsentState, PillTone> = { confirmed: 'success', declined: 'danger', not_confirmed: 'muted' }

type Open = 'confirm' | 'decline' | 'reset' | null

/**
 * Whether this person may be sent marketing, as the CRM holds it, on their
 * record: the state, when and how it got there, and the one or two things a
 * colleague may do about it as themselves. Recording consent asks where the
 * consent comes from, because a colleague cannot make it up; declining and
 * resetting ask once and say what follows.
 */
export const ConsentBlock = ({ consent, recordId }: { consent: NewsletterConsent | null; recordId: string }) => {
  const { i18n, t } = useTranslation('commsNewsletter')
  const { t: commonT } = useTranslation('common')
  const locale = i18n.language
  const refusal = useNewsletterRefusal()
  const update = useUpdateNewsletterConsent()
  const [open, setOpen] = useState<Open>(null)
  const [reason, setReason] = useState('')
  const [reasonError, setReasonError] = useState('')
  const [error, setError] = useState('')
  const formId = useId()
  if (!consent) return <p className="text-sm text-[color:var(--tx3)]">{t('record.consent.unknown')}</p>

  const close = () => { setOpen(null); setError(''); setReason(''); setReasonError('') }
  const write = (state: NewsletterConsentState, why?: string) => {
    setError('')
    return update.mutateAsync({ recordId, update: why ? { reason: why, state } : { state } })
      .then(close)
      .catch((failure: unknown) => setError(refusal(failure, t('record.consent.failed'))))
  }
  const recordConsent = (event: FormEvent) => {
    event.preventDefault()
    if (!reason.trim()) { setReasonError(commonT('required')); return }
    setReasonError('')
    void write('confirmed', reason.trim())
  }
  const via = consent.source ? t(`record.consent.via.${consent.source}`) : ''
  const line = consent.at
    ? t(`record.consent.lines.${consent.state}`, { via, when: formatDay(consent.at, locale) })
    : t(`record.consent.lines.${consent.state}Undated`)

  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Pill height="control" radius="chip" tone={TONE[consent.state]}>{t(`record.consent.states.${consent.state}`)}</Pill>
        <span className="text-[color:var(--tx)]">{line}</span>
      </div>
      <div className="flex flex-wrap gap-2">
        {consent.state === 'confirmed' ? null : (
          <button className="admin-button admin-button-secondary admin-button-compact" onClick={() => setOpen('confirm')}
            type="button">{t('record.consent.actions.confirm')}</button>
        )}
        {consent.state === 'declined' ? null : (
          <button className="admin-button admin-button-secondary admin-button-compact" onClick={() => setOpen('decline')}
            type="button">{t('record.consent.actions.decline')}</button>
        )}
        {consent.state === 'not_confirmed' ? null : (
          <button className="admin-button admin-button-secondary admin-button-compact" onClick={() => setOpen('reset')}
            type="button">{t('record.consent.actions.reset')}</button>
        )}
      </div>
      {error && open === null ? <p className="text-xs text-[color:var(--danger-text)]" role="alert">{error}</p> : null}
      {open === 'confirm' ? (
        <Dialog description={t('record.consent.confirmDialog.lead')} dismissDisabled={update.isPending} onClose={close} open
          title={t('record.consent.confirmDialog.title')}>
          <form className="grid gap-4 pt-3" id={formId} noValidate onSubmit={recordConsent}>
            <FormField error={reasonError} help={t('record.consent.confirmDialog.reasonHelp')} label={t('record.consent.confirmDialog.reason')}
              required>
              <Textarea autoFocus maxLength={500} onChange={(event) => { setReasonError(''); setReason(event.target.value) }} rows={3}
                value={reason} />
            </FormField>
            <FormError>{error}</FormError>
            <FormActions>
              <button className="admin-button admin-button-secondary" disabled={update.isPending} onClick={close} type="button">
                {t('actions.cancel')}
              </button>
              <button className="admin-button admin-button-primary" disabled={update.isPending} type="submit">
                {t('record.consent.confirmDialog.confirm')}
              </button>
            </FormActions>
          </form>
        </Dialog>
      ) : null}
      <ConfirmDialog
        body={t('record.consent.declineDialog.body')}
        cancelLabel={t('actions.cancel')}
        confirmLabel={t('record.consent.declineDialog.confirm')}
        destructive
        onCancel={close}
        onConfirm={() => void write('declined')}
        open={open === 'decline'}
        pending={update.isPending}
        title={t('record.consent.declineDialog.title')}
      />
      <ConfirmDialog
        body={t('record.consent.resetDialog.body')}
        cancelLabel={t('actions.cancel')}
        confirmLabel={t('record.consent.resetDialog.confirm')}
        onCancel={close}
        onConfirm={() => void write('not_confirmed')}
        open={open === 'reset'}
        pending={update.isPending}
        title={t('record.consent.resetDialog.title')}
      />
    </div>
  )
}
