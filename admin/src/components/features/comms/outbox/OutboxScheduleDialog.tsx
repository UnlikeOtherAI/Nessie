import { useId, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'

import { Dialog } from '../../../shared/Dialog'
import { FormActions, FormError } from '../../../shared/FormActions'
import { Input } from '../../../shared/FormControls'
import { FormField } from '../../../shared/FormField'
import { formatMoment, fromLocalInput, localTimeZone, toLocalInput } from '../newsletter/newsletter-format'

/** Nine tomorrow morning, in the reader's own zone: a sensible default for a first message. */
const tomorrowMorning = (now: number): string => {
  const date = new Date(now + 86_400_000)
  date.setHours(9, 0, 0, 0)
  return date.toISOString()
}

/**
 * When a message should go, in the reader's own zone. The message waits in
 * Scheduled, where it can be sent now or taken back.
 */
export const OutboxScheduleDialog = ({ busy, from, initial, name, now, onClose, onSchedule, problem }: {
  busy: boolean
  /** The From address when the message is an email. */
  from?: string
  /** The agent's suggested time, when it is still ahead. */
  initial: string | null
  /** Who it goes to. */
  name: string
  now: number
  onClose: () => void
  onSchedule: (sendAt: string) => void
  /** Why scheduling was refused, said where it was asked. */
  problem?: string
}) => {
  const { i18n, t } = useTranslation('commsOutbox')
  const formId = useId()
  const [value, setValue] = useState(() => toLocalInput(initial ?? tomorrowMorning(now)))
  const iso = fromLocalInput(value)
  const inFuture = iso !== null && new Date(iso).getTime() > now
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (iso && inFuture) onSchedule(iso)
  }
  return (
    <Dialog
      description={from ? t('schedule.emailLead', { name, from }) : t('schedule.lead', { name })}
      dismissDisabled={busy}
      footer={(
        <FormActions>
          <button className="admin-button admin-button-secondary" disabled={busy} onClick={onClose} type="button">
            {t('schedule.cancel')}
          </button>
          <button className="admin-button admin-button-primary" disabled={busy || !inFuture} form={formId} type="submit">
            {t('schedule.confirm')}
          </button>
        </FormActions>
      )}
      onClose={onClose}
      open
      title={t('schedule.title')}
    >
      <form className="grid gap-3 pt-3" id={formId} noValidate onSubmit={submit}>
        <FormField
          error={value && !inFuture ? t('schedule.past') : undefined}
          help={t('schedule.help', { zone: localTimeZone() })}
          label={t('schedule.when')}
        >
          <Input autoFocus onChange={(event) => setValue(event.target.value)} type="datetime-local" value={value} />
        </FormField>
        {iso && inFuture ? (
          <p className="text-sm text-[color:var(--tx2)]">{t('schedule.summary', { name, when: formatMoment(iso, i18n.language) })}</p>
        ) : null}
        <FormError>{problem}</FormError>
      </form>
    </Dialog>
  )
}
