import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { CrmField, CrmObject, CrmRecord } from '@nessie/schemas'
import { CrmFieldControl } from './CrmFieldControl'
import { fieldRequired, recordFormLayout, WIDE_TYPES } from './record-form-layout'

/**
 * A record's fields as both record forms draw them — the form that adds a
 * record and the one that edits it. What a person fills in first comes
 * first; the rest of the CRM's fields wait behind "More fields", open when
 * one of them already holds a value or has something to say. Each field sits
 * in a box of its own, so a form can tell when the person leaves a field
 * (`onLeave`) or presses Enter in a one-line input inside it (`onEnter`).
 */
export const CrmRecordFields = ({
  disabled,
  editable,
  errorOf,
  initialValues,
  onChange,
  onEnter,
  onLeave,
  placedBy,
  redactedKeys = [],
  schema,
  valueOf,
}: {
  disabled: boolean
  /** Whether the person may change this field here. */
  editable: (field: CrmField) => boolean
  errorOf: (field: CrmField) => string | undefined
  /** Values a new record starts with, which count as filled in when the fields are placed. */
  initialValues?: Record<string, unknown>
  onChange: (field: CrmField, value: unknown) => void
  onEnter?: (field: CrmField) => void
  onLeave?: (field: CrmField) => void
  /** The record the fields are placed by. It is read once, so a field never moves while someone types in it. */
  placedBy?: CrmRecord
  redactedKeys?: string[]
  schema: CrmObject
  valueOf: (field: CrmField) => unknown
}) => {
  const { t } = useTranslation('commsCrm')
  const [openPicker, setOpenPicker] = useState<string | null>(null)
  const [placement] = useState(() => ({ initialValues, record: placedBy }))
  const layout = recordFormLayout(schema, placement.record, placement.initialValues)
  const [moreOpen, setMoreOpen] = useState(() =>
    layout.more.some((group) => group.fields.some((field) => valueOf(field) != null)))
  const moreSays = layout.more.some((group) => group.fields.some((field) => errorOf(field)))
  const moreCount = layout.more.reduce((sum, group) => sum + group.fields.length, 0)

  const control = (field: CrmField) => (
    <div
      className={WIDE_TYPES.has(field.type) || field.type === 'personal_name' ? 'sm:col-span-2' : undefined}
      key={field.key}
      onBlur={onLeave ? (event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) onLeave(field)
      } : undefined}
      onKeyDown={onEnter ? (event) => {
        if (event.key === 'Enter' && event.target instanceof HTMLInputElement && !event.nativeEvent.isComposing) {
          onEnter(field)
        }
      } : undefined}
    >
      <CrmFieldControl
        disabled={disabled}
        error={errorOf(field)}
        field={{ ...field, readOnly: !editable(field), required: fieldRequired(field) }}
        scope={schema}
        openPicker={openPicker}
        onOpenPicker={setOpenPicker}
        onChange={(value) => onChange(field, value)}
        redacted={redactedKeys.includes(field.key)}
        value={valueOf(field)}
      />
    </div>
  )

  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2">{layout.primary.map(control)}</div>
      {moreCount > 0 ? (
        <details className="grid gap-4" onToggle={(event) => setMoreOpen(event.currentTarget.open)}
          open={moreOpen || moreSays}>
          <summary className="cursor-pointer text-sm font-medium text-[color:var(--lnk)] hover:underline">
            {t('profiles.moreFieldsCount', { count: moreCount })}
          </summary>
          {layout.more.map((group) => (
            <div className="grid gap-4" key={group.key}>
              {group.label ? <p className="text-sm font-semibold text-[color:var(--tx)]">{group.label}</p> : null}
              <div className="grid gap-4 sm:grid-cols-2">{group.fields.map(control)}</div>
            </div>
          ))}
        </details>
      ) : null}
    </>
  )
}
