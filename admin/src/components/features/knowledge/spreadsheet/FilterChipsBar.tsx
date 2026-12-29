import { KNOWLEDGE_ICONS, KnowledgeGlyph } from '../knowledge-icons'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { columnIndexToLabel, formatA1Range } from '@nessie/schemas'
import type {
  SpreadsheetFilterCriterion,
  SpreadsheetFilterModel,
} from '../../../../facades/knowledge/spreadsheet-hooks'

/**
 * What is currently hidden, and why, said in words under the action bar.
 *
 * Sheets leaves this implicit — a funnel icon on a header and nothing else —
 * and people routinely miss that a sheet is filtered at all. The chips bar is
 * the deliberate departure: every active criterion is named, each can be
 * cleared on its own, and `Re-apply` is here because re-application is explicit
 * (editing a value does not re-filter until asked).
 */

type ConditionOp = Extract<SpreadsheetFilterCriterion, { kind: 'condition' }>['op']

const OP_LABEL_KEYS: Record<ConditionOp, string> = {
  between: 'filterOperatorBetween',
  contains: 'filterOperatorContains',
  empty: 'filterOperatorEmpty',
  endsWith: 'filterOperatorEndsWith',
  eq: 'filterOperatorEquals',
  gt: 'filterOperatorGreaterThan',
  gte: 'filterOperatorGreaterThanOrEqual',
  lt: 'filterOperatorLessThan',
  lte: 'filterOperatorLessThanOrEqual',
  ne: 'filterOperatorNotEquals',
  notContains: 'filterOperatorNotContains',
  notEmpty: 'filterOperatorNotEmpty',
  startsWith: 'filterOperatorStartsWith',
}

export const criterionLabel = (
  column: number,
  criterion: SpreadsheetFilterCriterion,
  headerLabel: string | undefined,
  t: TFunction<'spreadsheet'>,
): string => {
  const name = headerLabel?.trim() || t('columnNamed', { column: columnIndexToLabel(column) })
  if (criterion.kind === 'values') {
    const shown = criterion.values.slice(0, 2).join(', ')
    const rest = Math.max(0, criterion.values.length - 2)
    return criterion.values.length === 0
      ? t('filterValuesBlanksOnly', { column: name })
      : t('filterValuesSummary', {
          blanks: criterion.blanks ? t('filterValuesIncludeBlanks') : '',
          column: name,
          rest: rest > 0 ? t('filterValuesMore', { count: rest }) : '',
          values: shown,
        })
  }
  const operator = t(OP_LABEL_KEYS[criterion.op])
  if (criterion.op === 'empty' || criterion.op === 'notEmpty') {
    return t('filterConditionNoValue', { column: name, operator })
  }
  if (criterion.op === 'between') {
    return t('filterConditionBetween', {
      column: name,
      first: criterion.value,
      second: criterion.value2 ?? '',
    })
  }
  return t('filterConditionValue', {
    column: name,
    operator,
    value: criterion.value,
  })
}

type FilterChipsBarProps = {
  canWrite: boolean
  headerLabels?: Record<number, string>
  model: SpreadsheetFilterModel
  onClearAll: () => void
  onClearColumn: (column: number) => void
  onReapply: () => void
  pending?: boolean
}

export const FilterChipsBar = ({
  canWrite,
  headerLabels,
  model,
  onClearAll,
  onClearColumn,
  onReapply,
  pending = false,
}: FilterChipsBarProps) => {
  const { t } = useTranslation('spreadsheet')
  const entries = Object.entries(model.columns).map(([column, criterion]) => ({
    column: Number(column),
    criterion,
  }))
  if (entries.length === 0) return null

  return (
    <div
      className="flex flex-wrap items-center gap-1.5 border-b border-[color:var(--sep)] bg-[color:var(--sb)] px-3 py-1.5"
      data-testid="spreadsheet-filter-chips"
    >
      <span className="text-xs text-[color:var(--tx3)]">
        {t('filteredRange', { range: formatA1Range(model.range) })}
      </span>
      {entries.map(({ column, criterion }) => (
        <span
          className="inline-flex items-center gap-1 rounded-full border border-[color:var(--sep)] bg-[color:var(--panel)] px-2 py-0.5 text-xs text-[color:var(--tx2)]"
          data-testid={`spreadsheet-filter-chip-${column}`}
          key={column}
        >
          {criterionLabel(column, criterion, headerLabels?.[column], t)}
          {canWrite ? <button
            aria-label={t('clearColumnFilter', { column: columnIndexToLabel(column) })}
            className="text-[color:var(--tx3)] hover:text-[color:var(--tx)]"
            disabled={pending}
            onClick={() => onClearColumn(column)}
            type="button"
          >
            <KnowledgeGlyph icon={KNOWLEDGE_ICONS.x} />
          </button> : null}
        </span>
      ))}
      {canWrite ? <div className="ml-auto flex shrink-0 gap-1.5">
        <button
          className="admin-button admin-button-secondary admin-button-compact gap-1.5"
          data-testid="spreadsheet-filter-reapply"
          disabled={pending}
          onClick={onReapply}
          title={t('reapplyFilterTitle')}
          type="button"
        >
          <KnowledgeGlyph icon={KNOWLEDGE_ICONS.refresh} />
          {t('reapply')}
        </button>
        <button
          className="admin-button admin-button-secondary admin-button-compact"
          disabled={pending}
          onClick={onClearAll}
          type="button"
        >
          {t('clearAll')}
        </button>
      </div> : null}
    </div>
  )
}
