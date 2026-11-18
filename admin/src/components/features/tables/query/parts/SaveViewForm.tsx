import { useEffect, useState, type FormEvent } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import type { TableDetailResponse } from '@nessie/schemas'
import { useTabParam } from '../../../../../navigation/useTabParam'
import { Input } from '../../../../shared/FormControls'
import { FormField } from '../../../../shared/FormField'
import { tableRefusalMessage, useSaveTableView } from '../../api'
import { liveColumns } from '../../grid/column-types'
import { ALL_ROWS_TAB } from '../../page/TableViewsStrip'
import { buildTableQuery } from '../../query-state'
import type { TableQueryState } from '../../useTableQueryState'

type SaveViewFormProps = {
  detail: TableDetailResponse
  state: TableQueryState
  onClose: () => void
}

/**
 * Save as a view: a name, and the view is made from what the bar shows — its
 * filter, sort, summary, search and hidden columns — then opened.
 * docs/plans/2026-11-17-team-databases/interface.md → "Save as a view"
 */
export const SaveViewForm = ({ detail, onClose, state }: SaveViewFormProps) => {
  const { t } = useTranslation('tablesQuery')
  const save = useSaveTableView(detail.table.id)
  const [name, setName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState<string | null>(null)
  const viewIds = detail.views.map((view) => view.id)
  const [, selectView] = useTabParam('view', [ALL_ROWS_TAB, ...viewIds], ALL_ROWS_TAB)

  // The new view opens once the table's views list it.
  useEffect(() => {
    if (!saved || !viewIds.includes(saved)) return
    selectView(saved)
    onClose()
  }, [onClose, saved, selectView, viewIds])

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const trimmed = name.trim()
    if (!trimmed) { setError(t('saveView.needsName')); return }
    const liveKeys = liveColumns(detail.columns).map((column) => column.key)
    save.mutate({
      name: trimmed,
      query: buildTableQuery(detail.table.key, { ...state.parts, hidden: [] }, liveKeys),
      layout: { hiddenColumns: state.parts.hidden, widths: {}, footer: {} },
    }, {
      onSuccess: (view) => setSaved(view.id),
      onError: (failure) => setError(tableRefusalMessage(failure)),
    })
  }

  return (
    <form className="grid w-[min(24rem,calc(100vw-2rem))] gap-3 p-4" data-testid="save-view" noValidate
      onSubmit={submit}>
      <p className="text-sm text-[color:var(--tx2)]">
        <Trans components={{ em: <em /> }} i18nKey="saveView.body" ns="tablesQuery" />
      </p>
      <FormField error={error ?? undefined} label={t('saveView.name')} required>
        <Input autoComplete="off" autoFocus maxLength={200} onChange={(event) => { setName(event.target.value);
          setError(null) }} value={name} />
      </FormField>
      <div className="flex justify-end gap-2">
        <button className="admin-button admin-button-secondary" onClick={onClose} type="button">
          {t('saveView.cancel')}
        </button>
        <button aria-busy={save.isPending || saved !== null} className="admin-button admin-button-primary"
          disabled={save.isPending || saved !== null} type="submit">
          {t('saveView.save')}
        </button>
      </div>
    </form>
  )
}
