import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type { CreateComplianceObligationInput } from '../../../../facades/finance-compliance/api'
import type { FinanceEntity } from '../../../../facades/finance-entities/api'
import { Button } from '../../../primitives/Button'
import { Input, Select } from '../../../shared/FormControls'
import { FormField } from '../../../shared/FormField'

const CATEGORIES = [
  'vat', 'vat_ledger', 'ec_sales', 'intrastat', 'einvoice', 'cit', 'cit_advance',
  'annual_accounts', 'confirmation_statement', 'beneficial_owner', 'payroll',
  'payroll_annual', 'saft_export', 'dac8', 'other',
] as const

const FORMATS = ['xml', 'json', 'csv', 'txt', 'sie4', 'xbrl', 'pdf', 'portal', 'none'] as const
const CADENCES = ['one_off', 'monthly', 'quarterly', 'annual', 'real_time', 'event_driven'] as const

export function parseReminderDays(raw: string): number[] | null {
  const trimmed = raw.trim()
  if (!trimmed) return []
  const parts = trimmed.split(',').map((item) => Number(item.trim()))
  if (parts.some((n) => !Number.isInteger(n) || n < 0 || n > 365) || parts.length > 12) return null
  return [...new Set(parts)].sort((a, b) => b - a)
}

type AddDeadlineFormProps = {
  busy: boolean
  defaultEntityId: string
  entities: readonly FinanceEntity[]
  onCancel: () => void
  onSubmit: (input: CreateComplianceObligationInput, report: (message: string) => void) => Promise<boolean>
}

export function AddDeadlineForm({
  busy,
  defaultEntityId,
  entities,
  onCancel,
  onSubmit,
}: AddDeadlineFormProps) {
  const { t } = useTranslation('finance')
  const { t: common } = useTranslation('common')
  const [entityId, setEntityId] = useState(defaultEntityId || entities[0]?.id || '')
  const [title, setTitle] = useState('')
  const [authority, setAuthority] = useState('')
  const [dueDate, setDueDate] = useState(() => new Date().toISOString().slice(0, 10))
  const [category, setCategory] = useState<(typeof CATEGORIES)[number]>('other')
  const [exportFormat, setExportFormat] = useState<(typeof FORMATS)[number]>('portal')
  const [cadence, setCadence] = useState<(typeof CADENCES)[number]>('one_off')
  const [exportDialect, setExportDialect] = useState('')
  const [reminders, setReminders] = useState('30, 14, 7, 3, 1')
  const [notes, setNotes] = useState('')
  const [error, setError] = useState<string | undefined>()

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!entityId || !title.trim() || !authority.trim() || !/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) {
      setError(t('compliance.validation.requiredFields'))
      return
    }
    const reminderDays = parseReminderDays(reminders)
    if (!reminderDays) {
      setError(t('compliance.validation.invalidReminders'))
      return
    }
    setError(undefined)
    await onSubmit({
      entityId,
      title: title.trim(),
      authority: authority.trim(),
      category,
      exportFormat,
      exportDialect: exportDialect.trim() || null,
      cadence,
      periodKey: 'custom',
      dueDate,
      reminderDaysBefore: reminderDays,
      notes: notes.trim() || null,
      source: 'manual',
    }, setError)
  }

  return (
    <form
      className="admin-card grid max-w-3xl gap-3 p-4"
      data-compliance-add-form
      noValidate
      onSubmit={(event) => { void handleSubmit(event) }}
    >
      <h3 className="text-sm font-semibold text-[color:var(--tx)]">{t('compliance.deadlines.addTitle')}</h3>
      <div className="finance-field-row">
        <FormField className="finance-field" label={t('compliance.fields.entity')} required>
          <Select disabled={busy} value={entityId} onChange={(e) => setEntityId(e.target.value)}>
            {entities.map((entity) => (
              <option key={entity.id} value={entity.id}>{entity.name} ({entity.countryCode})</option>
            ))}
          </Select>
        </FormField>
        <FormField className="finance-field" label={t('compliance.fields.title')} required>
          <Input disabled={busy} maxLength={160} value={title} onChange={(e) => setTitle(e.target.value)} />
        </FormField>
      </div>
      <div className="finance-field-row">
        <FormField className="finance-field" label={t('compliance.fields.authority')} required>
          <Input disabled={busy} maxLength={120} value={authority} onChange={(e) => setAuthority(e.target.value)} />
        </FormField>
        <FormField className="finance-field" label={t('compliance.fields.dueDate')} required>
          <Input disabled={busy} type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
        </FormField>
      </div>
      <div className="finance-field-row">
        <FormField className="finance-field" label={t('compliance.fields.category')}>
          <Select
            disabled={busy}
            value={category}
            onChange={(e) => setCategory(e.target.value as (typeof CATEGORIES)[number])}
          >
            {CATEGORIES.map((item) => (
              <option key={item} value={item}>{t(`compliance.categories.${item}`)}</option>
            ))}
          </Select>
        </FormField>
        <FormField className="finance-field" label={t('compliance.fields.exportFormat')}>
          <Select
            disabled={busy}
            value={exportFormat}
            onChange={(e) => setExportFormat(e.target.value as (typeof FORMATS)[number])}
          >
            {FORMATS.map((item) => (
              <option key={item} value={item}>{t(`compliance.formats.${item}`)}</option>
            ))}
          </Select>
        </FormField>
        <FormField className="finance-field" label={t('compliance.fields.cadence')}>
          <Select
            disabled={busy}
            value={cadence}
            onChange={(e) => setCadence(e.target.value as (typeof CADENCES)[number])}
          >
            {CADENCES.map((item) => (
              <option key={item} value={item}>{t(`compliance.cadences.${item}`)}</option>
            ))}
          </Select>
        </FormField>
      </div>
      <div className="finance-field-row">
        <FormField className="finance-field" label={t('compliance.fields.exportDialect')}>
          <Input
            disabled={busy}
            maxLength={160}
            value={exportDialect}
            onChange={(e) => setExportDialect(e.target.value)}
          />
        </FormField>
        <FormField className="finance-field" label={t('compliance.fields.reminders')}>
          <Input disabled={busy} value={reminders} onChange={(e) => setReminders(e.target.value)} />
        </FormField>
      </div>
      <FormField className="finance-field" label={t('compliance.fields.notes')}>
        <Input disabled={busy} maxLength={1000} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </FormField>
      {error && <p className="text-sm text-[color:var(--danger-text)]" role="alert">{error}</p>}
      <div className="flex flex-wrap items-center gap-2">
        <Button loading={busy} type="submit" variant="primary">{t('compliance.actions.saveDeadline')}</Button>
        <Button disabled={busy} onClick={onCancel} variant="secondary">{common('cancel')}</Button>
      </div>
    </form>
  )
}
