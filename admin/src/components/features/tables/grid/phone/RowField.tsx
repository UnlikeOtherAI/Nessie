import { useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TableRow } from '@nessie/schemas'
import { Input, Select, Textarea } from '../../../../shared/FormControls'
import { Switch } from '../../../../primitives/Switch'
import { editText, parseCellInput } from '../cell-format'
import { columnType, isNumericType, type GridColumn } from '../column-types'
import type { CellSaveResult } from '../useRowWrites'
import { valueRefusalSentence } from '../value-refusals'

/** How long "Saved" stays beside a field after it saved. */
const SAVED_FOR_MS = 2_000

type RowFieldProps = {
  row: TableRow
  column: GridColumn
  canEdit: boolean
  locale: string
  yesNo: { yes: string; no: string }
  save: (row: TableRow, column: GridColumn, value: TableRow['values'][string]) => Promise<CellSaveResult>
}

/**
 * One column of a row, as a labelled field in its type's editor. It saves
 * when it is left and says "Saved" beside it for a moment; a value that does
 * not fit shows its reason in red under it. docs/plans/2026-11-17-team-databases/interface.md → "Phones"
 */
export const RowField = ({ canEdit, column, locale, row, save, yesNo }: RowFieldProps) => {
  const { t } = useTranslation('tablesGrid')
  const id = useId()
  const type = columnType(column)
  const stored = row.values[column.key]
  const [text, setText] = useState(() => editText(column, stored, locale))
  const [focused, setFocused] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const [pending, setPending] = useState(false)

  // A value that changed on the server shows here, unless the person is typing in this field.
  useEffect(() => {
    if (!focused) setText(editText(column, stored, locale))
  }, [column, focused, locale, stored])
  useEffect(() => {
    if (!saved) return undefined
    const timer = window.setTimeout(() => setSaved(false), SAVED_FOR_MS)
    return () => window.clearTimeout(timer)
  }, [saved])

  const commit = async (value: string) => {
    const parsed = parseCellInput(column, value, locale, yesNo)
    if (!parsed.ok) { setError(valueRefusalSentence(parsed.code, column)); return }
    if (parsed.value === (stored ?? null)) { setError(null); return }
    setPending(true)
    const result = await save(row, column, parsed.value)
    setPending(false)
    if (result.kind === 'refused') { setError(result.sentence); return }
    setError(null)
    if (result.kind === 'saved') setSaved(true)
  }

  const describedBy = error ? `${id}-error` : undefined
  const common = {
    'aria-describedby': describedBy, 'aria-invalid': error ? true : undefined, disabled: !canEdit, id,
    onBlur: () => { setFocused(false); void commit(text) },
    onFocus: () => setFocused(true),
  }

  let control
  if (type === 'boolean') {
    control = (
      <Switch checked={stored === true} disabled={!canEdit || pending} label={column.name}
        onChange={(checked) => void commit(checked ? yesNo.yes : yesNo.no)} />
    )
  } else if (type === 'multiline') {
    control = <Textarea {...common} onChange={(event) => setText(event.target.value)} rows={4} value={text} />
  } else if (type === 'enum' && column.kind === 'enum') {
    control = (
      <Select {...common} onBlur={() => setFocused(false)}
        onChange={(event) => { setText(event.target.value); void commit(event.target.value) }} value={text}>
        <option value="">{t('editor.blank')}</option>
        {column.options.choices.map((choice) => <option key={choice.code} value={choice.code}>{choice.label}</option>)}
      </Select>
    )
  } else {
    control = (
      <Input {...common} autoComplete="off" className={isNumericType(type) ? 'text-right tabular-nums' : undefined}
        inputMode={type === 'integer' ? 'numeric' : type === 'decimal' ? 'decimal' : type === 'email' ? 'email'
          : type === 'url' ? 'url' : type === 'phone' ? 'tel' : undefined}
        onChange={(event) => setText(event.target.value)}
        type={type === 'date' ? 'date' : type === 'instant' ? 'datetime-local' : 'text'} value={text} />
    )
  }

  return (
    <div className="grid gap-1.5" data-testid={`row-field-${column.key}`}>
      <div className="flex items-baseline justify-between gap-2">
        <label className="text-sm font-medium text-[color:var(--tx)]" htmlFor={type === 'boolean' ? undefined : id}>
          {column.name}
        </label>
        {saved ? <span aria-live="polite" className="text-xs text-[color:var(--success-text)]">{t('phone.saved')}</span>
          : null}
      </div>
      {control}
      {error ? <p className="text-xs text-[color:var(--danger-text)]" id={describedBy} role="alert">{error}</p> : null}
    </div>
  )
}
