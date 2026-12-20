import { useRef, useState, type FormEvent } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import type { TableCellValue, TableDetailResponse } from '@nessie/schemas'
import { Dialog } from '../../../shared/Dialog'
import { Disclosure } from '../../../shared/Disclosure'
import { Input } from '../../../shared/FormControls'
import { FormField } from '../../../shared/FormField'
import { SwitchRow } from '../../../shared/SwitchRow'
import {
  tableRefusalMessage, useAddColumn, useColumnTypePreview, useReorderColumns, useUpdateColumn,
} from '../api'
import { formatCount } from '../present'
import {
  definitionOf, draftOf, draftProblems, emptyDraft, updateOf, type ColumnDraft,
} from './column-draft'
import { liveColumns, typeStorage, type GridColumn } from './column-types'
import { ColumnChoicesEditor, ColumnNumberFields, ColumnTypeList } from './ColumnTypeFields'
import { columnRefusal } from './value-refusals'

/** Add (from **+**), insert beside a column, or edit one. */
export type ColumnDialogMode =
  | { kind: 'add' }
  | { kind: 'insert'; besideId: string; side: 'left' | 'right' }
  | { kind: 'edit'; column: GridColumn }

type ColumnDialogProps = {
  detail: TableDetailResponse
  mode: ColumnDialogMode
  onClose: () => void
  /** Show these rows: close the dialog and show the rows a refusal named, the first 100. */
  onShowRows: (rowIds: string[]) => void
}

/** What a refused save left to say: values that would be emptied, or a switch that cannot go on yet. */
type Held =
  | { kind: 'convert'; count: number; examples: TableCellValue[]; rowIds: string[] }
  | { kind: 'switch'; which: 'required' | 'unique'; sentence: string; rowIds: string[] }
  | { kind: 'other'; sentence: string }

/**
 * The column dialog: name, type with a gloss each, unit and decimal places,
 * the choices, what it holds, Can't be empty and No duplicates, and for an
 * existing column the key agents use. A type change that would empty values
 * says how many first, and its button names the cost.
 * docs/plans/2026-11-17-team-databases/interface.md → "5. Add or edit a column"
 */
export const ColumnDialog = ({ detail, mode, onClose, onShowRows }: ColumnDialogProps) => {
  const { t } = useTranslation('tablesGrid')
  const { t: tq } = useTranslation('tablesQuery')
  const { t: common } = useTranslation('common')
  const tableId = detail.table.id
  const editing = mode.kind === 'edit' ? mode.column : null
  const nameRef = useRef<HTMLInputElement>(null)
  const [draft, setDraft] = useState<ColumnDraft>(() => editing ? draftOf(editing) : emptyDraft())
  const [tried, setTried] = useState(false)
  const [held, setHeld] = useState<Held | null>(null)
  const add = useAddColumn(tableId)
  const update = useUpdateColumn(tableId)
  const reorder = useReorderColumns(tableId)
  const pending = add.isPending || update.isPending || reorder.isPending
  const problems = tried ? draftProblems(draft) : []
  // A type change on a column with values: what it would empty, asked as soon as the type is picked.
  const toKind = editing && typeStorage(draft.type).kind !== editing.kind ? typeStorage(draft.type).kind : null
  const options = editing && toKind ? updateOf(editing, draft).options : undefined
  const previewed = useColumnTypePreview(tableId, toKind && detail.table.rowCount > 0 ? editing?.id ?? null : null,
    toKind ? { kind: toKind, ...(options ? { options } : {}) } : null)
  const preview = toKind ? previewed.data ?? null : null
  const converting: Extract<Held, { kind: 'convert' }> | null = held?.kind === 'convert' ? held
    : preview && preview.unconvertible > 0
      ? { kind: 'convert', count: preview.unconvertible, examples: preview.examples, rowIds: preview.rowIds }
      : null

  const change = (next: Partial<ColumnDraft>) => {
    setDraft((current) => ({ ...current, ...next }))
    // A different type, or a switch turned back off, is a different question: what the server said no longer holds.
    if (next.type !== undefined || next.required === false || next.unique === false) setHeld(null)
  }

  const refused = (error: unknown) => {
    const refusal = columnRefusal(error)
    const rowIds = refusal?.rowIds ?? []
    if (refusal?.code === 'unconvertible_values') {
      setHeld({ kind: 'convert', count: refusal.count ?? 0, examples: refusal.examples ?? [], rowIds })
    } else if (refusal?.code === 'empty_required_cells' || refusal?.code === 'repeated_values') {
      setHeld({ kind: 'switch', which: refusal.code === 'repeated_values' ? 'unique' : 'required',
        sentence: tableRefusalMessage(error), rowIds })
    } else {
      setHeld({ kind: 'other', sentence: tableRefusalMessage(error) })
    }
  }

  /** Put a column made by Insert beside the one it was inserted from. */
  const placeInserted = (after: TableDetailResponse, beforeIds: ReadonlySet<string>) => {
    if (mode.kind !== 'insert') { onClose(); return }
    const order = liveColumns(after.columns).map((column) => column.id)
    const created = order.find((id) => !beforeIds.has(id))
    if (!created) { onClose(); return }
    const rest = order.filter((id) => id !== created)
    const at = rest.indexOf(mode.besideId)
    rest.splice(at < 0 ? rest.length : mode.side === 'left' ? at : at + 1, 0, created)
    reorder.mutate({ columnIds: rest }, { onSuccess: onClose, onError: refused })
  }

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setTried(true)
    if (draftProblems(draft).length > 0) return
    if (editing) {
      const request = updateOf(editing, draft, converting !== null)
      if (Object.keys(request).length === 0) { onClose(); return }
      update.mutate({ columnId: editing.id, update: request }, { onSuccess: onClose, onError: refused })
      return
    }
    const beforeIds = new Set(liveColumns(detail.columns).map((column) => column.id))
    add.mutate(definitionOf(draft), { onSuccess: (after) => placeInserted(after, beforeIds), onError: refused })
  }

  const showRows = (rowIds: string[]) => { onShowRows(rowIds); onClose() }
  const saveLabel = converting
    ? t('column.changeAndEmpty', { count: converting.count, formatted: formatCount(converting.count) })
    : editing ? t('column.save') : t('column.add')
  const switchHeld = (which: 'required' | 'unique') => held?.kind === 'switch' && held.which === which ? held : null

  return (
    <Dialog initialFocusRef={nameRef} onClose={onClose} open size="lg"
      title={editing ? t('column.editTitle') : t('column.addTitle')}>
      <form className="grid gap-4" noValidate onSubmit={submit}>
        <FormField error={problems.includes('name') ? common('required') : undefined} label={t('column.name')} required>
          <Input aria-label={t('column.name')} autoComplete="off" maxLength={200}
            onChange={(event) => change({ name: event.target.value })}
            ref={nameRef} required value={draft.name} />
        </FormField>
        <ColumnTypeList draft={draft} onChange={change} />
        <ColumnNumberFields draft={draft} onChange={change}
          scaleError={problems.includes('scale') ? t('column.problems.scale') : undefined} />
        <ColumnChoicesEditor choicesError={problems.includes('choices') ? t('column.problems.choices') : undefined}
          draft={draft} onChange={change} />
        <FormField label={t('column.description')}>
          <Input aria-label={t('column.description')} autoComplete="off" maxLength={2_000}
            onChange={(event) => change({ description: event.target.value })}
            value={draft.description} />
        </FormField>
        <div className="grid gap-3">
          <SwitchRow checked={draft.required} label={t('column.required')}
            onChange={(required) => change({ required })} />
          <HeldSwitch held={switchHeld('required')} onShowRows={showRows} />
          <SwitchRow checked={draft.unique} label={t('column.unique')} onChange={(unique) => change({ unique })} />
          <HeldSwitch held={switchHeld('unique')} onShowRows={showRows} />
        </div>
        {editing ? (
          <Disclosure label={t('column.forAgents')}>
            <p className="text-sm text-[color:var(--tx2)]">
              <Trans components={{ code: <code /> }} i18nKey="column.agentsCall" ns="tablesGrid"
                values={{ key: editing.key }} />
            </p>
          </Disclosure>
        ) : null}
        {converting ? <ConvertPreview held={converting} onShowRows={showRows} type={draft.type} /> : null}
        {!converting && preview && preview.rowsChecked > 0 ? (
          <p className="text-sm text-[color:var(--tx2)]" data-testid="column-converts" role="status">
            {tq('typePreview.allConvert', { count: preview.rowsChecked, formatted: formatCount(preview.rowsChecked) })}
          </p>
        ) : null}
        {held?.kind === 'other' ? (
          <p className="text-xs text-[color:var(--danger-text)]" role="alert">{held.sentence}</p>
        ) : null}
        <div className="flex justify-end gap-2 pt-1">
          <button className="admin-button admin-button-secondary" onClick={onClose} type="button">
            {common('cancel')}
          </button>
          <button aria-busy={pending} className={`admin-button ${converting ? 'admin-button-danger'
            : 'admin-button-primary'}`} disabled={pending} type="submit">
            {saveLabel}
          </button>
        </div>
      </form>
    </Dialog>
  )
}

/** A switch refused in place: the count, and Show these rows. */
const HeldSwitch = ({ held, onShowRows }: {
  held: Extract<Held, { kind: 'switch' }> | null; onShowRows: (rowIds: string[]) => void
}) => {
  const { t } = useTranslation('tablesGrid')
  if (!held) return null
  return (
    <p className="-mt-1 flex flex-wrap items-center gap-x-2 text-xs text-[color:var(--danger-text)]" role="alert">
      {held.sentence}
      {held.rowIds.length > 0 ? (
        <button className="font-medium text-[color:var(--lnk)] hover:underline" onClick={() => onShowRows(held.rowIds)}
          type="button">
          {t('column.showRows')}
        </button>
      ) : null}
    </p>
  )
}

/** "38 values aren't whole numbers and will be emptied.", a few of them, and Show these rows. */
const ConvertPreview = ({ held, onShowRows, type }: {
  held: Extract<Held, { kind: 'convert' }>; onShowRows: (rowIds: string[]) => void; type: ColumnDraft['type']
}) => {
  const { t } = useTranslation('tablesGrid')
  const examples = held.examples.slice(0, 5).map((value) => String(value))
  return (
    <div className="grid gap-1.5 rounded-[var(--radius-sm)] border border-[color:var(--warning-border)]
      bg-[color:var(--warning-soft)] px-3 py-2 text-sm text-[color:var(--warning-text)]" data-testid="column-convert"
      role="alert">
      <p>
        <Trans components={{ strong: <strong /> }} i18nKey={`column.unconvertible.${type}`} ns="tablesGrid"
          values={{ count: held.count, formatted: formatCount(held.count) }} />
      </p>
      {examples.length > 0 ? <p className="text-xs">{examples.map((value) => `“${value}”`).join(' · ')}</p> : null}
      {held.rowIds.length > 0 ? (
        <div>
          <button className="text-xs font-medium text-[color:var(--lnk)] hover:underline"
            onClick={() => onShowRows(held.rowIds)} type="button">
            {t('column.showRows')}
          </button>
        </div>
      ) : null}
    </div>
  )
}
