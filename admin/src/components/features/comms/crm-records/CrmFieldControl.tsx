import { LifecycleStageSelect } from './LifecycleStageSelect'
import type { CrmObject } from '@nessie/schemas'
import { useId, type ReactNode } from 'react'
import { SectionLabel } from '../../../primitives/SectionLabel'
import {
  clientJsonForm,
  ClientOpeningHoursSchema,
  isLifecycleField,
  type ClientOpeningHours,
  ClientRecordReferenceSchema,
  type CrmField,
} from '@nessie/schemas'
import { Link } from 'react-router-dom'
import { crmRecordPath, type CrmScope } from '../../../../facades/comms-crm/records'
import { CrmReadOnlyValue } from './CrmReadOnlyValue'
import { CrmCompositeInputs } from './CrmCompositeInputs'
import { CrmJsonInputs } from './CrmJsonInputs'
import { CrmMultiValueInput } from './CrmMultiValueInput'
import { CrmOpeningHoursInput, CrmOpeningHoursValue } from './CrmOpeningHoursInput'
import { CrmReferenceInput } from './CrmReferenceInput'
import { useTranslation } from 'react-i18next'
import { FormField } from '../../../shared/FormField'
import { renderFieldError } from '../../../shared/FormFieldError'
import { Input, Select, Textarea } from '../../../shared/FormControls'
import { FIELD_HELP_KEYS, FIELD_PLACEHOLDERS, TEXT_LIKE_TYPES, usesTemplateLabel } from './record-form-layout'

const StructuredField = ({
  label,
  required,
  help,
  error,
  children,
}: {
  label: string
  required?: boolean
  help?: ReactNode
  error?: string
  children: ReactNode
}) => {
  const id = useId()
  const describedBy = [error ? `${id}-error` : null, help ? `${id}-help` : null]
    .filter(Boolean)
    .join(' ')
  return (
    <fieldset
      aria-describedby={describedBy || undefined}
      aria-invalid={Boolean(error)}
      className="grid min-w-0 gap-2"
    >
      <legend className="mb-2">
        <SectionLabel as="span" size="sm">
          {label}
          {required ? ' *' : ''}
        </SectionLabel>
      </legend>
      {children}
      {help ? (
        <p className="text-xs text-[color:var(--tx3)]" id={`${id}-help`}>
          {help}
        </p>
      ) : null}
      {renderFieldError(id, error)}
    </fieldset>
  )
}

const displayValue = (value: unknown) => (value == null ? '' : typeof value === 'object' ? '' : String(value))

/** The text control an input of this field type is. */
const inputType = (type: CrmField['type']): string =>
  ['number', 'email', 'date', 'url'].includes(type) ? type
    : type === 'datetime' ? 'datetime-local' : type === 'phone' ? 'tel' : 'text'

/**
 * One CRM field as the control a person expects for its type, under the
 * label the CRM gives it — or a plainer one where the CRM still carries the
 * template's own ("Domains" reads "Website domains"). Known fields get a
 * line of help and a placeholder; a submit's refusal lands under the field.
 */
export const CrmFieldControl = ({
  field,
  value,
  onChange,
  disabled = false,
  error,
  redacted = false,
  scope,
  pickerId = field.key,
  openPicker,
  onOpenPicker,
}: {
  field: CrmField
  value: unknown
  onChange: (value: unknown) => void
  disabled?: boolean
  error?: string
  redacted?: boolean
  scope?: CrmScope & Partial<CrmObject>
  pickerId?: string
  openPicker?: string | null
  onOpenPicker?: (id: string | null) => void
}) => {
  const { t } = useTranslation('commsCrm')
  const readOnly = field.readOnly || redacted
  const hours = readOnly && !redacted && field.type === 'hours' ? ClientOpeningHoursSchema.safeParse(value) : null
  const json = field.type === 'json' ? clientJsonForm(field.config?.schema) : null
  const text = displayValue(value)
  const label = isLifecycleField(field.key) ? t('lifecycle.label') : usesTemplateLabel(field) ? t(`fieldNames.${field.key}`, { defaultValue: field.label }) : field.label
  const help = readOnly
    ? (redacted ? undefined : t('fields.readOnly'))
    : field.description || (FIELD_HELP_KEYS.has(field.key) ? t(`fieldHelp.${field.key}`) : undefined)
  const placeholder = FIELD_PLACEHOLDERS[field.key]
  const required = field.required && !field.hasDefault
  const localTime = field.type === 'datetime' && text ? new Date(text) : null
  const localDateText =
    localTime && Number.isFinite(localTime.getTime())
      ? new Date(localTime.getTime() - localTime.getTimezoneOffset() * 60_000).toISOString()
      : text
  const dateValue =
    field.type === 'datetime' && text
      ? localDateText.slice(0, 16)
      : field.type === 'date'
        ? text.slice(0, 10)
        : text
  if (field.multiple && TEXT_LIKE_TYPES.has(field.type) && !readOnly) {
    return (
      <StructuredField error={error} help={help} label={label} required={required}>
        <CrmMultiValueInput
          disabled={disabled}
          label={label}
          onChange={onChange}
          placeholder={placeholder}
          type={inputType(field.type) as 'text' | 'email' | 'tel' | 'url' | 'number'}
          value={value}
        />
      </StructuredField>
    )
  }
  if (field.multiple && field.type !== 'select' && !readOnly) {
    const values = Array.isArray(value) ? value : []
    return (
      <StructuredField error={error} help={help} label={label} required={required}>
        {values.map((item, index) => (
          <div className="flex items-end gap-2" key={index}>
            <div className="min-w-0 flex-1">
              <CrmFieldControl
                disabled={disabled}
                scope={scope}
                pickerId={`${pickerId}:${index}`}
                openPicker={openPicker}
                onOpenPicker={onOpenPicker}
                field={{ ...field, multiple: false, required: false, label: `${label} ${index + 1}` }}
                onChange={(next) =>
                  onChange(values.map((entry, position) => (position === index ? next : entry)))
                }
                value={item}
              />
            </div>
            <button
              aria-label={t('fields.removeValue', { number: index + 1 })}
              className="admin-button admin-button-secondary"
              disabled={disabled}
              onClick={() => onChange(values.filter((_, position) => position !== index))}
              type="button"
            >
              {t('fields.remove')}
            </button>
          </div>
        ))}
        <button
          className="admin-button admin-button-secondary justify-self-start"
          disabled={disabled}
          onClick={() =>
            onChange([
              ...values,
              field.type === 'boolean'
                ? false
                : ['personal_name', 'location', 'currency', 'json'].includes(field.type)
                  ? {}
                  : null,
            ])
          }
          type="button"
        >
          {t('fields.addAnother')}
        </button>
      </StructuredField>
    )
  }
  const structured =
    ['personal_name', 'location', 'currency', 'hours', 'json', 'reference'].includes(field.type) || readOnly
  const control = readOnly ? (
    redacted ? (
      <p className="py-2 text-sm text-[color:var(--tx2)]">{t('fields.restricted')}</p>
    ) : hours?.success ? (
      <CrmOpeningHoursValue value={hours.data} />
    ) : field.type === 'reference' && scope ? (
      <div className="grid gap-2">
        {(Array.isArray(value) ? value : [value]).map((item, index) => {
          const reference = ClientRecordReferenceSchema.safeParse(item)
          return reference.success ? (
            <Link
              className="text-sm text-[color:var(--lnk)] underline"
              key={index}
              to={crmRecordPath(
                { ...scope, kind: 'objects', objectId: reference.data.objectId },
                reference.data.recordId,
              )}
            >
              {reference.data.displayName ?? t('profiles.linkedRecord')}
            </Link>
          ) : (
            <CrmReadOnlyValue key={index} value={item} />
          )
        })}
      </div>
    ) : (
      <CrmReadOnlyValue value={value} />
    )
  ) : ['personal_name', 'location', 'currency'].includes(field.type) ? (
    <CrmCompositeInputs
      disabled={disabled}
      onChange={onChange}
      type={field.type as 'personal_name' | 'location' | 'currency'}
      value={value}
    />
  ) : field.type === 'hours' ? (
    <CrmOpeningHoursInput
      disabled={disabled}
      onChange={onChange}
      value={value as ClientOpeningHours | null}
    />
  ) : field.type === 'json' && json ? (
    <CrmJsonInputs disabled={disabled} node={json} value={value} onChange={onChange} />
  ) : field.type === 'reference' && scope && onOpenPicker ? (
    <CrmReferenceInput
      disabled={disabled}
      onChange={onChange}
      onOpen={onOpenPicker}
      open={openPicker === pickerId}
      pickerId={pickerId}
      scope={scope}
      targets={field.targetObjectIds ?? []}
      value={value}
    />
  ) : field.type === 'boolean' ? (
    <Select
      disabled={disabled}
      onChange={(event) => onChange(event.target.value === '' ? null : event.target.value === 'true')}
      value={value === null || value === undefined ? '' : String(value)}
    >
      <option value="">{t('fields.emptyValue')}</option>
      <option value="true">{t('fields.yes')}</option>
      <option value="false">{t('fields.no')}</option>
    </Select>
  ) : field.type === 'select' && !field.multiple && isLifecycleField(field.key) ? (
    <LifecycleStageSelect disabled={disabled} emptyLabel={t('fields.emptyValue')} onChange={(next) => onChange(next || null)}
      options={field.options} schema={scope?.fields ? scope as CrmObject : undefined} value={text} />
  ) : field.type === 'select' ? (
    <Select
      disabled={disabled}
      multiple={field.multiple}
      onChange={(event) =>
        onChange(
          field.multiple
            ? Array.from(event.target.selectedOptions).map((option) => option.value)
            : event.target.value || null,
        )
      }
      value={field.multiple ? (Array.isArray(value) ? (value as string[]) : []) : text}
    >
      {!field.multiple && text && !field.options.some((option) => option.value === text) ? (
        <option value={text}>{t('fields.unavailableChoice')}</option>
      ) : null}
      {!field.multiple ? <option value="">{t('fields.emptyValue')}</option> : null}
      {field.options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </Select>
  ) : field.multiple || field.type === 'textarea' ? (
    <Textarea
      disabled={disabled}
      onChange={(event) =>
        onChange(
          field.multiple ? event.target.value.split('\n').filter(Boolean) : event.target.value || null,
        )
      }
      placeholder={placeholder}
      rows={3}
      value={text}
    />
  ) : (
    <Input
      disabled={disabled}
      onChange={(event) =>
        onChange(
          event.target.value === ''
            ? null
            : field.type === 'number'
              ? Number(event.target.value)
              : field.type === 'datetime'
                ? Number.isFinite(new Date(event.target.value).getTime())
                  ? new Date(event.target.value).toISOString()
                  : event.target.value
                : event.target.value,
        )
      }
      placeholder={placeholder}
      step={field.type === 'number' ? 'any' : undefined}
      type={inputType(field.type)}
      value={dateValue}
    />
  )
  return structured ? (
    <StructuredField error={error} help={help} label={label} required={required}>
      {control}
    </StructuredField>
  ) : (
    <FormField error={error} help={help} label={label} required={required}>
      {control}
    </FormField>
  )
}
