import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { columnType, isNumericType, type GridColumn } from './column-types'
import { GRID_LAYERS } from './grid-geometry'
import { editingKeyAction } from './grid-keys'

export type CellCommit = { text: string; drow: number; dcol: number }

type CellEditorProps = {
  column: GridColumn
  /** What the field opens with: the value as typed, or the key that started editing. */
  initialText: string
  /** The sentence under the field when the value did not fit. */
  error: string | null
  pending: boolean
  onCommit: (commit: CellCommit) => void
  onCancel: () => void
  /** The editor's own label, for a screen reader: the column's name. */
  label: string
}

const FIELD = 'h-full w-full min-w-0 border-0 bg-[color:var(--sheet-bg)] px-2 text-[13px] text-[color:var(--sheet-ink)]'
  + ' outline-none'

/**
 * The editor a cell opens: a text field, a long-text box, a number field, a
 * date or date-and-time picker, or the choices as a list. Enter saves and
 * moves down, Tab saves and moves right, Escape abandons; a value that does
 * not fit keeps the editor open with its reason under it.
 */
export const CellEditor = ({ column, error, initialText, label, onCancel, onCommit, pending }: CellEditorProps) => {
  const { t } = useTranslation('tablesGrid')
  const type = columnType(column)
  const [text, setText] = useState(initialText)
  const field = useRef<HTMLInputElement & HTMLTextAreaElement & HTMLSelectElement>(null)
  useEffect(() => {
    const element: HTMLElement | null = field.current
    if (!element) return
    element.focus()
    // A text field or a long-text box may open holding the key that started
    // editing. The caret goes after what is there, so the next key is not put
    // in front of it.
    const takesFreeText = element instanceof HTMLTextAreaElement
      || (element instanceof HTMLInputElement && element.type === 'text')
    if (takesFreeText) element.setSelectionRange(element.value.length, element.value.length)
  }, [])

  // Set once the person has saved or abandoned with a key, so the blur that follows does not save a second time.
  const settled = useRef(false)
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.nativeEvent.isComposing) return
    const action = editingKeyAction(event, { multiline: type === 'multiline' })
    if (!action) return
    event.preventDefault()
    event.stopPropagation()
    if (action.kind === 'cancel') { settled.current = true; onCancel() }
    if (action.kind === 'commit' && !pending) {
      settled.current = true
      onCommit({ text: field.current?.value ?? text, drow: action.drow, dcol: action.dcol })
    }
  }
  // Leaving the field saves it where it is, as a spreadsheet does; a refusal reopens the question with its reason.
  const onBlur = () => {
    if (settled.current || pending) return
    settled.current = true
    onCommit({ text: field.current?.value ?? text, drow: 0, dcol: 0 })
  }
  // A second invalid attempt can have the same error. Re-arm blur when the person edits again.
  const change = (value: string) => {
    settled.current = false
    setText(value)
  }
  const describedBy = error ? `cell-editor-error-${column.id}` : undefined
  const common = {
    'aria-describedby': describedBy, 'aria-invalid': error ? true : undefined, 'aria-label': label,
    onBlur, onKeyDown, ref: field,
  }

  let control
  if (type === 'multiline') {
    control = (
      <textarea {...common} className={`${FIELD} min-h-24 resize-none py-1.5`}
        onChange={(event) => change(event.target.value)} value={text} />
    )
  } else if (type === 'enum' && column.kind === 'enum') {
    const choices = column.options.choices
    control = (
      <select {...common} className={`${FIELD} py-1`} onChange={(event) => change(event.target.value)}
        onDoubleClick={() => {
          if (pending) return
          settled.current = true
          onCommit({ text: field.current?.value ?? text, drow: 1, dcol: 0 })
        }}
        size={Math.min(choices.length + 1, 8)} value={text}>
        <option value="">{t('editor.blank')}</option>
        {choices.map((choice) => <option key={choice.code} value={choice.code}>{choice.label}</option>)}
      </select>
    )
  } else {
    const inputType = type === 'date' ? 'date' : type === 'instant' ? 'datetime-local' : 'text'
    control = (
      <input {...common} autoComplete="off"
        className={`${FIELD} ${isNumericType(type) ? 'text-right tabular-nums' : ''}`}
        inputMode={type === 'integer' ? 'numeric' : type === 'decimal' ? 'decimal' : type === 'email' ? 'email'
          : type === 'url' ? 'url' : type === 'phone' ? 'tel' : undefined}
        onChange={(event) => change(event.target.value)} type={inputType} value={text} />
    )
  }
  const tall = type === 'multiline' || type === 'enum'

  return (
    <div className={`absolute left-0 top-0 flex w-full min-w-48 flex-col ${tall ? '' : 'h-full'}`}
      data-testid="cell-editor" onClick={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()} onPointerDown={(event) => event.stopPropagation()}
      style={{ zIndex: GRID_LAYERS.editing }}>
      <div className={`flex w-full ${tall ? '' : 'h-full'} overflow-hidden border-2
        ${error ? 'border-[color:var(--danger)]' : 'border-[color:var(--sheet-cursor)]'} bg-[color:var(--sheet-bg)]
        shadow-[0_6px_20px_var(--sheet-editor-shadow)]`}>
        {control}
      </div>
      {error ? (
        <p className="mt-1 rounded-[var(--radius-sm)] border border-[color:var(--danger-border)]
          bg-[color:var(--sheet-bg)] px-2 py-1 text-xs font-medium text-[color:var(--danger-text)]
          shadow-[0_6px_20px_var(--sheet-editor-shadow)]" id={describedBy} role="alert">
          {error}
        </p>
      ) : null}
    </div>
  )
}
