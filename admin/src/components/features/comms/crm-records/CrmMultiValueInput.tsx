import { useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Icon } from '../../../primitives/icons'
import { Input } from '../../../shared/FormControls'

type Kind = 'text' | 'email' | 'tel' | 'url' | 'number'

const rowsOf = (value: unknown): string[] => {
  const values = Array.isArray(value) ? value.map((item) => (item == null ? '' : String(item))) : []
  return values.length > 0 ? values : ['']
}
/** The value the rows hand up: only what was typed. */
const valueOf = (rows: string[], type: Kind): unknown => {
  const typed = rows.map((row) => row.trim()).filter(Boolean)
  return typed.length ? (type === 'number' ? typed.map(Number) : typed) : null
}

/**
 * A field that takes several values, as a person expects it: one input is
 * always there to type into, "Add another" puts a second beneath it, and a
 * row can be taken away once there is more than one. Empty rows are the
 * form's own; the value handed up holds only what was typed. A value that
 * arrives from elsewhere — the record as somebody else saved it — replaces
 * the rows.
 */
export const CrmMultiValueInput = ({ disabled, label, onChange, placeholder, type, value }: {
  disabled?: boolean
  label: string
  onChange: (value: unknown) => void
  placeholder?: string
  type: Kind
  value: unknown
}) => {
  const { t } = useTranslation('commsCrm')
  const baseId = useId()
  const [rows, setRows] = useState<string[]>(() => rowsOf(value))
  useEffect(() => {
    setRows((current) =>
      JSON.stringify(valueOf(current, type)) === JSON.stringify(value ?? null) ? current : rowsOf(value))
  }, [type, value])
  const update = (next: string[]) => {
    setRows(next)
    onChange(valueOf(next, type))
  }
  return (
    <div className="grid gap-2">
      {rows.map((row, index) => (
        <div className="flex items-center gap-2" key={index}>
          <Input
            aria-label={rows.length > 1 ? `${label} ${index + 1}` : label}
            disabled={disabled}
            id={`${baseId}-${index}`}
            onChange={(event) => update(rows.map((item, position) => (position === index ? event.target.value : item)))}
            placeholder={placeholder}
            type={type}
            value={row}
          />
          {rows.length > 1 ? (
            <button
              aria-label={t('fields.removeValue', { number: index + 1 })}
              className="comms-icon-button shrink-0"
              disabled={disabled}
              onClick={() => update(rows.filter((_, position) => position !== index))}
              type="button"
            >
              <Icon name="x" size="sm" />
            </button>
          ) : null}
        </div>
      ))}
      <button
        className="justify-self-start text-sm text-[color:var(--lnk)] hover:underline disabled:opacity-50"
        disabled={disabled || rows.some((row) => row.trim() === '')}
        onClick={() => update([...rows, ''])}
        type="button"
      >
        {t('fields.addAnother')}
      </button>
    </div>
  )
}
