import type { ReactNode } from 'react'
import { SectionLabel } from '../../../primitives/SectionLabel'
import {
  clientJsonForm,
  type ClientOpeningHours,
  ClientRecordReferenceSchema,
  type CrmField,
} from '@nessie/schemas'
import { Link } from 'react-router-dom'
import { crmRecordPath, type CrmScope } from '../../../../facades/comms-crm/records'
import { CrmReadOnlyValue } from './CrmReadOnlyValue'
import { CrmCompositeInputs } from './CrmCompositeInputs'
import { CrmJsonInputs } from './CrmJsonInputs'
import { CrmOpeningHoursInput } from './CrmOpeningHoursInput'
import { CrmReferenceInput } from './CrmReferenceInput'
import { useTranslation } from 'react-i18next'
import { FormField } from '../../../shared/FormField'
import { Input, Select, Textarea } from '../../../shared/FormControls'

const StructuredField = ({
  label,
  required,
  help,
  children,
}: {
  label: string
  required?: boolean
  help?: ReactNode
  children: ReactNode
}) => (
  <fieldset className="grid min-w-0 gap-2">
    <legend className="mb-2">
      <SectionLabel as="span" size="sm">
        {label}
        {required ? ' *' : ''}
      </SectionLabel>
    </legend>
    {children}
    {help ? <p className="text-xs text-[color:var(--tx3)]">{help}</p> : null}
  </fieldset>
)

const displayValue = (value: unknown) => (value == null ? '' : typeof value === 'object' ? '' : String(value))
export const CrmFieldControl = ({
  field,
  value,
  onChange,
  disabled = false,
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
  redacted?: boolean
  scope?: CrmScope
  pickerId?: string
  openPicker?: string | null
  onOpenPicker?: (id: string | null) => void
}) => {
  const { t } = useTranslation('commsCrm')
  const readOnly = field.readOnly || redacted
  const json = field.type === 'json' ? clientJsonForm(field.config?.schema) : null
  const text = displayValue(value)
  const type = ['number', 'email', 'date', 'datetime', 'url'].includes(field.type)
    ? field.type === 'datetime'
      ? 'datetime-local'
      : field.type
    : field.type === 'phone'
      ? 'tel'
      : 'text'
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
  if (field.multiple && field.type !== 'select' && !readOnly) {
    const values = Array.isArray(value) ? value : []
    return (
      <fieldset className="grid gap-2">
        <legend className="mb-2 text-sm font-semibold text-[color:var(--tx)]">{field.label}</legend>
        {values.map((item, index) => (
          <div className="flex items-end gap-2" key={index}>
            <div className="min-w-0 flex-1">
              <CrmFieldControl
                disabled={disabled}
                scope={scope}
                pickerId={`${pickerId}:${index}`}
                openPicker={openPicker}
                onOpenPicker={onOpenPicker}
                field={{ ...field, multiple: false, required: false, label: `${field.label} ${index + 1}` }}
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
                : field.type === 'number'
                  ? 0
                  : ['personal_name', 'location', 'currency', 'json'].includes(field.type)
                    ? {}
                    : null,
            ])
          }
          type="button"
        >
          {t('fields.addValue')}
        </button>
      </fieldset>
    )
  }
  const Container =
    ['personal_name', 'location', 'currency', 'hours', 'json', 'reference'].includes(field.type) || readOnly
      ? StructuredField
      : FormField
  return (
    <Container
      help={readOnly ? (redacted ? undefined : t('fields.readOnly')) : field.description || undefined}
      label={field.label}
      required={field.required && !field.hasDefault}
    >
      {readOnly ? (
        redacted ? (
          <p className="py-2 text-sm text-[color:var(--tx2)]">{t('fields.restricted')}</p>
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
          required={field.required && !field.hasDefault}
          step={field.type === 'number' ? 'any' : undefined}
          inputMode={field.type === 'decimal' ? 'decimal' : undefined}
          type={type}
          value={dateValue}
        />
      )}
    </Container>
  )
}
