import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TableRow } from '@nessie/schemas'
import { Input, Select, Textarea } from '../../../../shared/FormControls'
import { Switch } from '../../../../primitives/Switch'
import { editText, parseCellInput, tableEditBase } from '../cell-format'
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
  // The grid's overlay owns pending and saved values. Only unfinished or refused input lives here.
  const [draft, setDraft] = useState<{ text: string; original: TableRow } | null>(null)
  const text = draft?.text ?? editText(column, stored, locale)
  const revision = useRef(0)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const [pending, setPending] = useState(false)

  useEffect(() => {
    if (!saved) return undefined
    const timer = window.setTimeout(() => setSaved(false), SAVED_FOR_MS)
    return () => window.clearTimeout(timer)
  }, [saved])

  const edit = (value: string) => {
    revision.current += 1
    setDraft((current) => ({ text: value, original: current?.original ?? row }))
    setSaved(false)
    setError(null)
  }

  const commit = async (value: string, original = row) => {
    if (!canEdit || original.id !== row.id) return
    const change = ++revision.current
    setSaved(false)
    const parsed = parseCellInput(column, value, locale, yesNo)
    if (!parsed.ok) { setError(valueRefusalSentence(parsed.code, column)); return }
    setDraft(null)
    setError(null)
    const base = tableEditBase(original, row, column.key, parsed.value)
    if (!base) return
    setPending(true)
    const result = await save(base, column, parsed.value)
    setPending(false)
    if (change !== revision.current) return
    if (result.kind === 'refused') {
      if (type !== 'boolean' && type !== 'enum') setDraft({ text: value, original })
      setError(result.sentence)
      return
    }
    if (result.kind === 'saved') setSaved(true)
  }

  const describedBy = error ? `${id}-error` : undefined
  const common = {
    'aria-describedby': describedBy, 'aria-invalid': error ? true : undefined, disabled: !canEdit, id,
  }
  const saveDraft = () => { if (draft !== null) void commit(draft.text, draft.original) }

  let control
  if (type === 'boolean') {
    control = (
      <Switch checked={stored === true} disabled={!canEdit || pending} label={column.name}
        onChange={(checked) => void commit(checked ? yesNo.yes : yesNo.no)} />
    )
  } else if (type === 'multiline') {
    control = <Textarea {...common} onBlur={saveDraft} onChange={(event) => edit(event.target.value)}
      rows={4} value={text} />
  } else if (type === 'enum' && column.kind === 'enum') {
    control = (
      <Select {...common} onChange={(event) => void commit(event.target.value)} value={text}>
        <option value="">{t('editor.blank')}</option>
        {column.options.choices.map((choice) => <option key={choice.code} value={choice.code}>{choice.label}</option>)}
      </Select>
    )
  } else {
    control = (
      <Input {...common} autoComplete="off" className={isNumericType(type) ? 'text-right tabular-nums' : undefined}
        inputMode={type === 'integer' ? 'numeric' : type === 'decimal' ? 'decimal' : type === 'email' ? 'email'
          : type === 'url' ? 'url' : type === 'phone' ? 'tel' : undefined}
        onBlur={saveDraft} onChange={(event) => edit(event.target.value)}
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
