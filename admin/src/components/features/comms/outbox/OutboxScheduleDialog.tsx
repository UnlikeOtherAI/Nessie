import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'

import { Input } from '../../../shared/FormControls'
import { FormDialog } from '../../../shared/FormDialog'
import { FormField } from '../../../shared/FormField'
import { formatMoment, fromLocalInput, localTimeZone, toLocalInput } from '../newsletter/newsletter-format'

const tomorrowMorning = (now: number): string => {
  const date = new Date(now + 86_400_000)
  date.setHours(9, 0, 0, 0)
  return date.toISOString()
}

/** When a message should go, in the reader's own zone. */
export const OutboxScheduleDialog = ({ busy, from, initial, name, now, onClose, onSchedule, problem }: {
  busy: boolean
  from?: string
  initial: string | null
  name: string
  now: number
  onClose: () => void
  onSchedule: (sendAt: string) => void
  problem?: string
}) => {
  const { i18n, t } = useTranslation('commsOutbox')
  const [value, setValue] = useState(() => toLocalInput(initial ?? tomorrowMorning(now)))
  const iso = fromLocalInput(value)
  const inFuture = iso !== null && new Date(iso).getTime() > now
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (iso && inFuture) onSchedule(iso)
  }
  return (
    <FormDialog
      cancelLabel={t('schedule.cancel')}
      description={from ? t('schedule.emailLead', { name, from }) : t('schedule.lead', { name })}
      error={problem ?? null}
      onClose={onClose}
      onSubmit={submit}
      open
      pending={busy}
      submitDisabled={!inFuture}
      submitLabel={t('schedule.confirm')}
      title={t('schedule.title')}
    >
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
    </FormDialog>
  )
}
