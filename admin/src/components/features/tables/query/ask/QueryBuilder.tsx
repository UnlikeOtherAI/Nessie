import { useTranslation } from 'react-i18next'
import { EditorSection } from '../controls'
import { pickableFields, type QueryField } from '../fields'
import { FilterEditor } from '../filter/FilterEditor'
import { ColumnsEditor } from '../parts/ColumnsEditor'
import { SortEditor } from '../parts/SortEditor'
import { sortableKeys, sortOptions } from '../parts/sort-options'
import { SummariseEditor } from '../parts/SummariseEditor'
import { keptOrder } from '../summary'
import { builderCanDraw } from './drawable'
import type { AskPanelState } from './useAskPanel'

type QueryBuilderProps = {
  ask: AskPanelState
  fields: ReadonlyMap<string, QueryField>
  locale: string
  tableId: string
  onEditCode: () => void
}

/**
 * Behind Change it and Build it by hand: Rows where, Summarise by, Sort, Show
 * columns, then Run — the bar's four parts laid out in full, on the question's
 * own copy of the query, so nothing on the grid moves until Run.
 * docs/plans/2026-11-17-team-databases/interface.md → "4. Ask a question"
 */
export const QueryBuilder = ({ ask, fields, locale, onEditCode, tableId }: QueryBuilderProps) => {
  const { t } = useTranslation('tablesQuery')
  const parts = ask.planParts
  if (!ask.plan || !parts) return null
  if (!builderCanDraw(parts, fields, locale)) {
    return (
      <div className="grid gap-2 text-sm text-[color:var(--tx2)]" data-testid="builder-undrawable">
        <p>{t('builder.undrawable')}</p>
        <div>
          <button className="admin-button admin-button-secondary" onClick={onEditCode} type="button">
            {t('ask.editCode')}
          </button>
        </div>
      </div>
    )
  }
  return (
    <div className="grid gap-4 border-t border-[color:var(--sep)] pt-3" data-testid="query-builder"
      key={ask.plan.revision}>
      <EditorSection title={t('builder.rowsWhere')}>
        <FilterEditor fields={fields} locale={locale} onChange={(where) => ask.editParts({ ...parts, where })}
          tableId={tableId} value={parts.where} />
      </EditorSection>
      <EditorSection title={t('builder.summariseBy')}>
        <SummariseEditor fields={fields} onChange={(summary) => ask.editParts({ ...parts, summary,
          order: keptOrder(parts.order, sortableKeys(fields, summary)) })} totals value={parts.summary} />
      </EditorSection>
      <EditorSection title={t('builder.sort')}>
        <SortEditor onChange={(order) => ask.editParts({ ...parts, order })}
          options={sortOptions(fields, parts.summary)} value={parts.order} />
      </EditorSection>
      {parts.summary ? null : (
        <EditorSection title={t('builder.showColumns')}>
          <ColumnsEditor fields={pickableFields(fields)} hidden={parts.hidden}
            onChange={(hidden) => ask.editParts({ ...parts, hidden })} />
        </EditorSection>
      )}
      <div>
        <button className="admin-button admin-button-primary" data-testid="builder-run" onClick={ask.run}
          type="button">
          {t('ask.run')}
        </button>
      </div>
    </div>
  )
}
