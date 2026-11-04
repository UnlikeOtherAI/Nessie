import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { COMMS_SERVICE_LIMITS, type CommsServiceFieldType } from '@nessie/schemas'

import { Icon } from '../../../primitives/icons'
import { Switch } from '../../../primitives/Switch'
import { Input, Select, Textarea } from '../../../shared/FormControls'
import { emptyField, type DraftIssue, type FieldDraft } from './service-draft'

const FIELD_TYPES: readonly CommsServiceFieldType[] = ['text', 'date', 'time', 'integer', 'enum']

/**
 * The details a customer gives, one row each: what it is called, what kind of
 * answer it takes, and whether it is required. A text detail says how long an
 * answer may be; a choice lists its choices.
 */
export const ServiceFieldsEditor = ({ fields, issues, onChange }: {
  fields: FieldDraft[]
  issues: DraftIssue[]
  onChange: (fields: FieldDraft[]) => void
}) => {
  const { t } = useTranslation('comms')
  const headingId = useId()
  const update = (key: string, patch: Partial<FieldDraft>) =>
    onChange(fields.map((field) => (field.key === key ? { ...field, ...patch } : field)))
  return (
    <div aria-labelledby={headingId} className="grid gap-2" data-testid="service-fields" role="group">
      <span className="form-field-label" id={headingId}>{t('services.dialog.fields')}</span>
      <ul className="grid gap-2">
        {fields.map((field, index) => {
          const issue = issues.find((item) => item.at === 'fields' && item.fieldKey === field.key)
          const label = field.name.trim() || t('services.dialog.fieldNumbered', { number: index + 1 })
          return (
            <li className="grid gap-2 rounded-lg border border-[color:var(--sep)] p-3" key={field.key}>
              <div className="flex flex-wrap items-center gap-2">
                <div className="min-w-0 flex-[1_1_12rem]">
                  <Input aria-label={t('services.dialog.fieldName', { number: index + 1 })}
                    maxLength={COMMS_SERVICE_LIMITS.fieldNameCharacters}
                    onChange={(event) => update(field.key, { name: event.target.value })}
                    placeholder={t('services.dialog.fieldNamePlaceholder')} value={field.name} />
                </div>
                <div className="min-w-0 flex-[1_1_8rem] sm:flex-none">
                  <Select aria-label={t('services.dialog.fieldType', { name: label })}
                    onChange={(event) => update(field.key, { type: event.target.value as CommsServiceFieldType })}
                    value={field.type}>
                    {FIELD_TYPES.map((type) => (
                      <option key={type} value={type}>{t(`services.dialog.fieldTypes.${type}`)}</option>
                    ))}
                  </Select>
                </div>
                <span className="flex items-center gap-2 text-sm text-[color:var(--tx2)]">
                  <Switch checked={field.required} label={t('services.dialog.fieldRequiredNamed', { name: label })}
                    onChange={(required) => update(field.key, { required })} />
                  <span aria-hidden="true">{t('services.dialog.fieldRequired')}</span>
                </span>
                <button aria-label={t('services.dialog.removeField', { name: label })}
                  className="admin-button admin-button-secondary admin-button-compact !px-2"
                  disabled={fields.length === 1}
                  onClick={() => onChange(fields.filter((item) => item.key !== field.key))} type="button">
                  <Icon name="x" size="sm" />
                </button>
              </div>
              {field.type === 'text' ? (
                <label className="flex flex-wrap items-center gap-2 text-xs text-[color:var(--tx3)]">
                  {t('services.dialog.fieldMaxLength')}
                  <span className="block w-24 min-w-0 shrink-0">
                    <Input className="!w-full min-w-0" inputMode="numeric"
                      onChange={(event) => update(field.key, { maxLength: event.target.value })}
                      size="compact" value={field.maxLength} />
                  </span>
                </label>
              ) : null}
              {field.type === 'enum' ? (
                <Textarea aria-label={t('services.dialog.fieldOptions', { name: label })} rows={3}
                  onChange={(event) => update(field.key, { options: event.target.value })}
                  placeholder={t('services.dialog.fieldOptionsPlaceholder')} value={field.options} />
              ) : null}
              {issue ? (
                <p className="text-xs text-[color:var(--danger-text)]">{t(`services.issues.fields.${issue.code}`)}</p>
              ) : null}
            </li>
          )
        })}
      </ul>
      <div>
        <button className="admin-button admin-button-secondary admin-button-compact"
          disabled={fields.length >= COMMS_SERVICE_LIMITS.fieldsPerService}
          onClick={() => onChange([...fields, emptyField()])} type="button">
          {t('services.dialog.addField')}
        </button>
      </div>
      <p className="text-xs text-[color:var(--tx3)]">{t('services.dialog.fieldsHelp')}</p>
    </div>
  )
}
