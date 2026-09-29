import type { CrmField } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import { FormField } from '../../../shared/FormField'
import { Input, Select, Textarea } from '../../../shared/FormControls'

const displayValue = (value: unknown): string => {
  if (value === null || value === undefined) return ''
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (Array.isArray(value)) return value.map(displayValue).filter(Boolean).join('\n')
  if (typeof value === 'object') {
    const object = value as Record<string, unknown>
    return ['amount', 'currency', 'name', 'city', 'country', 'display_name'].map((key) => displayValue(object[key]))
      .filter(Boolean).join(' ')
  }
  return ''
}
export const CrmFieldControl = ({ field, value, onChange, disabled = false, redacted = false }: {
  field: CrmField; value: unknown; onChange: (value: unknown) => void; disabled?: boolean; redacted?: boolean
}) => {
  const { t } = useTranslation('commsCrm')
  const readOnly = field.readOnly || redacted
  const text = displayValue(value)
  const type = ['number', 'email', 'date', 'datetime', 'url'].includes(field.type)
    ? field.type === 'datetime' ? 'datetime-local' : field.type : field.type === 'phone' ? 'tel' : 'text'
  const localTime = field.type === 'datetime' && text ? new Date(text) : null
  const localDateText = localTime && Number.isFinite(localTime.getTime())
    ? new Date(localTime.getTime() - localTime.getTimezoneOffset() * 60_000).toISOString() : text
  const dateValue = field.type === 'datetime' && text ? localDateText.slice(0,
    16) : field.type === 'date' ? text.slice(0, 10) : text
  if (field.multiple && field.type !== 'select' && !readOnly) {
    const values = Array.isArray(value) ? value : []
    return <fieldset className="grid gap-2">
      <legend className="mb-2 text-sm font-semibold text-[color:var(--tx)]">{field.label}</legend>
      {values.map((item, index) => <div className="flex items-end gap-2" key={index}>
        <div className="min-w-0 flex-1"><CrmFieldControl disabled={disabled}
          field={{ ...field, multiple: false, required: false, label: `${field.label} ${index + 1}` }}
          onChange={(next) => onChange(values.map((entry, position) => position === index ? next : entry))} value={item}
        /></div>
        <button aria-label={t('fields.removeValue', { number: index + 1 })}
          className="admin-button admin-button-secondary" disabled={disabled}
          onClick={() => onChange(values.filter((_, position) => position !== index))} type="button"
        >{t('fields.remove')}</button>
      </div>)}
      <button className="admin-button admin-button-secondary justify-self-start" disabled={disabled}
        onClick={() => onChange([...values,
          field.type === 'boolean' ? false : field.type === 'number' ? 0 : ''])} type="button"
      >{t('fields.addValue')}</button>
    </fieldset>
  }
  return <FormField help={readOnly ? t(redacted ? 'fields.restricted' : 'fields.readOnly') : field.description
    || undefined}
    label={field.label} required={field.required && !field.hasDefault}
  >
    {readOnly ? <p className="min-h-10 py-2 text-sm text-[color:var(--tx2)]">{redacted ? t('fields.restricted')
      : text || t('fields.managedValue')}</p>
      : field.type === 'boolean' ? <Select disabled={disabled} onChange={(event) =>
        onChange(event.target.value === '' ? null : event.target.value === 'true')}
        value={value === null || value === undefined ? '' : String(value)}
      >
        <option value="">{t('fields.emptyValue')}</option>
        <option value="true">{t('fields.yes')}</option><option value="false">{t('fields.no')}</option>
      </Select> : field.type === 'select' ? <Select disabled={disabled} multiple={field.multiple}
        onChange={(event) => onChange(field.multiple
          ? Array.from(event.target.selectedOptions).map((option) => option.value) : event.target.value || null)}
        value={field.multiple ? Array.isArray(value) ? value as string[] : [] : text}
      >
        {!field.multiple && text && !field.options.some((option) => option.value === text)
          ? <option value={text}>{t('fields.unavailableChoice')}</option> : null}
        {!field.multiple ? <option value="">{t('fields.emptyValue')}</option> : null}
        {field.options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
      </Select> : field.multiple || field.type === 'textarea' ? <Textarea disabled={disabled}
        onChange={(event) => onChange(field.multiple ? event.target.value.split('\n').filter(Boolean) : event.target.value || null)}
        rows={3} value={text}
      /> : <Input disabled={disabled} onChange={(event) => onChange(event.target.value === '' ? null
        : field.type === 'number' ? Number(event.target.value)
          : field.type === 'datetime' ? new Date(event.target.value).toISOString() : event.target.value)}
        required={field.required && !field.hasDefault} step={field.type === 'number' ? 'any' : undefined}
        type={type} value={dateValue}
      />}
  </FormField>
}
