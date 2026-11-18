import { useState } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import type { TablePredicate } from '@nessie/schemas'
import { TabBar } from '../../../../primitives/TabBar'
import {
  conditionId, filterDraftOf, filterPredicate, newCondition,
  type Condition, type ConditionGroup, type FilterDraft, type Match,
} from '../conditions'
import { pickableFields, type QueryField } from '../fields'
import { AddButton, RemoveButton } from '../controls'
import { ConditionRow } from './ConditionRow'

type FilterEditorProps = {
  fields: ReadonlyMap<string, QueryField>
  /** The filter as it is now: the bar's, or the question builder's own copy. */
  value: TablePredicate | null
  onChange: (where: TablePredicate | null) => void
  /** This table, which a lookup into another table leaves out. */
  tableId: string
  locale: string
}

const MatchChoice = ({ label, match, onChange }: { label: string; match: Match; onChange: (match: Match) => void }) => {
  const { t } = useTranslation('tablesQuery')
  return (
    <TabBar ariaLabel={label} collapse="never" items={[{ label: t('filter.all'), value: 'all' as const },
      { label: t('filter.any'), value: 'any' as const }]} onChange={onChange} role="radiogroup" size="sm"
    value={match} />
  )
}


/**
 * The Filter's conditions: "Show rows that match all | any of these", a row
 * per condition, Add a condition and Add a group. The bar and the question
 * builder both draw it; each change is the whole filter again, with the
 * conditions still being filled in left out.
 * docs/plans/2026-11-17-team-databases/interface.md → "Filter, Sort, Columns, Summarise"
 */
export const FilterEditor = ({ fields, locale, onChange, tableId, value }: FilterEditorProps) => {
  const { t } = useTranslation('tablesQuery')
  const [draft, setDraft] = useState<FilterDraft | null>(() => filterDraftOf(value, fields, locale))
  const first = pickableFields(fields)[0]

  if (!draft) {
    return (
      <div className="grid gap-3 text-sm text-[color:var(--tx2)]" data-testid="filter-undrawable">
        <p>{t('filter.undrawable')}</p>
        <div>
          <button className="admin-button admin-button-secondary" onClick={() => {
            setDraft({ match: 'all', items: [] })
            onChange(null)
          }} type="button">
            {t('filter.clear')}
          </button>
        </div>
      </div>
    )
  }

  const update = (next: FilterDraft) => {
    setDraft(next)
    onChange(filterPredicate(next, fields, locale))
  }
  const replaceItem = (id: string, item: Condition | ConditionGroup | null) => update({
    ...draft, items: draft.items.flatMap((current) => current.id === id ? (item ? [item] : []) : [current]),
  })
  const replaceInGroup = (group: ConditionGroup, id: string, condition: Condition | null) => {
    const conditions = group.conditions.flatMap((current) => current.id === id ? (condition ? [condition] : [])
      : [current])
    replaceItem(group.id, conditions.length > 0 ? { ...group, conditions } : null)
  }
  const opposite = (match: Match): Match => match === 'all' ? 'any' : 'all'

  return (
    <div className="grid gap-3" data-testid="filter-editor">
      <div className="flex flex-wrap items-center gap-2 text-sm text-[color:var(--tx2)]">
        <Trans components={{ choice: <MatchChoice label={t('filter.matchLabel')} match={draft.match}
          onChange={(match) => update({ ...draft, match })} /> }} i18nKey="filter.match" ns="tablesQuery" />
      </div>
      {draft.items.length === 0 ? <p className="text-sm text-[color:var(--tx3)]">{t('filter.none')}</p> : null}
      <ul className="grid gap-2">
        {draft.items.map((item) => item.kind === 'condition' ? (
          <li key={item.id}>
            <ConditionRow condition={item} fields={fields} onChange={(next) => replaceItem(item.id, next)}
              onRemove={() => replaceItem(item.id, null)} tableId={tableId} />
          </li>
        ) : (
          <li className="grid gap-2 border-l-2 border-[color:var(--sep)] pl-3" data-testid="filter-group"
            key={item.id}>
            <div className="flex flex-wrap items-center gap-2 text-sm text-[color:var(--tx2)]">
              <Trans components={{ choice: <MatchChoice label={t('filter.groupMatchLabel')} match={item.match}
                onChange={(match) => replaceItem(item.id, { ...item, match })} /> }}
                i18nKey="filter.groupMatch" ns="tablesQuery" />
              <span className="ml-auto">
                <RemoveButton label={t('filter.removeGroup')} onPress={() => replaceItem(item.id, null)} />
              </span>
            </div>
            {item.conditions.map((condition) => (
              <ConditionRow condition={condition} fields={fields} key={condition.id}
                onChange={(next) => replaceInGroup(item, condition.id, next)}
                onRemove={() => replaceInGroup(item, condition.id, null)} tableId={tableId} />
            ))}
            {first ? (
              <div>
                <AddButton onPress={() => replaceItem(item.id, {
                  ...item, conditions: [...item.conditions, newCondition(first)] })}>
                  {t('filter.addCondition')}
                </AddButton>
              </div>
            ) : null}
          </li>
        ))}
      </ul>
      {first ? (
        <div className="flex flex-wrap gap-1">
          <AddButton onPress={() => update({ ...draft, items: [...draft.items, newCondition(first)] })}>
            {t('filter.addCondition')}
          </AddButton>
          <AddButton onPress={() => update({ ...draft, items: [...draft.items,
            { kind: 'group', id: conditionId(), match: opposite(draft.match), conditions: [newCondition(first)] }] })}>
            {t('filter.addGroup')}
          </AddButton>
        </div>
      ) : null}
    </div>
  )
}
