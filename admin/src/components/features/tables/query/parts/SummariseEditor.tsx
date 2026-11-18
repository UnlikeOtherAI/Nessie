import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Select } from '../../../../shared/FormControls'
import type { TableSummaryParts } from '../../query-state'
import { AddButton, EditorSection, RemoveButton } from '../controls'
import { isTemporalKind, pickableFields, type QueryField } from '../fields'
import {
  GRAINS, MAX_GROUPS, MEASURE_OPS, NUMBER_OF_ROWS, measureOpsFor, summaryDraftOf, summaryParts,
  type Grain, type GroupBy, type Measure, type MeasureOp, type SummaryDraft,
} from '../summary'

type SummariseEditorProps = {
  fields: ReadonlyMap<string, QueryField>
  value: TableSummaryParts | null
  onChange: (summary: TableSummaryParts | null) => void
  /** The question builder: totals with no group are a summary too. */
  totals?: boolean
}

/**
 * Summarise: "Group rows by" one to three columns, a date by day, week,
 * month or year, and "Show for each group" Number of rows or a measure of a
 * column. docs/plans/2026-11-17-team-databases/interface.md → "Filter, Sort, Columns, Summarise"
 */
export const SummariseEditor = ({ fields, onChange, totals = false, value }: SummariseEditorProps) => {
  const { t } = useTranslation('tablesQuery')
  const [draft, setDraft] = useState<SummaryDraft | null>(() => summaryDraftOf(value, totals))
  const choices = pickableFields(fields)

  if (!draft) {
    return (
      <div className="grid gap-3 text-sm text-[color:var(--tx2)]" data-testid="summarise-undrawable">
        <p>{t('summarise.undrawable')}</p>
        <div>
          <button className="admin-button admin-button-secondary" onClick={() => {
            setDraft(summaryDraftOf(null, totals))
            onChange(null)
          }} type="button">
            {t('summarise.showRows')}
          </button>
        </div>
      </div>
    )
  }

  const update = (next: SummaryDraft) => {
    setDraft(next)
    onChange(summaryParts(next, totals))
  }
  const defaultGroup = (field: QueryField): GroupBy =>
    ({ field: field.key, grain: isTemporalKind(field.kind) ? 'month' : null })
  const nextGroupField = choices.find((field) => !draft.groups.some((group) => group.field === field.key))
  const columnsFor = (op: MeasureOp) => choices.filter((field) => measureOpsFor(field).includes(op))
  const offeredOps = MEASURE_OPS.filter((op) => op === 'count' || columnsFor(op).length > 0)
  const measureWith = (op: MeasureOp, measure: Measure): Measure => op === 'count' ? NUMBER_OF_ROWS
    : { op, field: columnsFor(op).some((field) => field.key === measure.field) ? measure.field
      : columnsFor(op)[0]?.key ?? null }
  const setGroup = (index: number, group: GroupBy | null) => update({ ...draft,
    groups: draft.groups.flatMap((current, at) => at === index ? (group ? [group] : []) : [current]) })
  const setMeasure = (index: number, measure: Measure | null) => update({ ...draft,
    measures: draft.measures.flatMap((current, at) => at === index ? (measure ? [measure] : []) : [current]) })

  return (
    <div className="grid gap-4" data-testid="summarise-editor">
      <EditorSection title={t('summarise.groupBy')}>
        {draft.groups.length === 0 ? <p className="text-sm text-[color:var(--tx3)]">{t('summarise.noGroups')}</p>
          : null}
        {draft.groups.map((group, index) => {
          const field = fields.get(group.field)
          return (
            <div className="flex flex-wrap items-center gap-2" data-testid="summarise-group"
              key={`${group.field}:${index}`}>
              <Select aria-label={t('summarise.groupColumn')} className="min-w-0 flex-1 basis-40"
                onChange={(event) => {
                  const next = fields.get(event.target.value)
                  if (next) setGroup(index, defaultGroup(next))
                }} value={group.field}>
                {choices.map((candidate) => (
                  <option key={candidate.key} value={candidate.key}>{candidate.name}</option>
                ))}
              </Select>
              {field && isTemporalKind(field.kind) ? (
                <Select aria-label={t('summarise.grainLabel')} className="min-w-0 flex-1 basis-28"
                  onChange={(event) => setGroup(index, { ...group, grain: event.target.value as Grain })}
                  value={group.grain ?? 'day'}>
                  {GRAINS.map((grain) => <option key={grain} value={grain}>{t(`summarise.grain.${grain}`)}</option>)}
                </Select>
              ) : null}
              <RemoveButton label={t('summarise.removeGroup')} onPress={() => setGroup(index, null)} />
            </div>
          )
        })}
        {nextGroupField && draft.groups.length < MAX_GROUPS ? (
          <div>
            <AddButton onPress={() => update({ ...draft, groups: [...draft.groups, defaultGroup(nextGroupField)] })}>
              {t('summarise.addGroup')}
            </AddButton>
          </div>
        ) : null}
      </EditorSection>
      <EditorSection title={t('summarise.showFor')}>
        {draft.measures.map((measure, index) => (
          <div className="flex flex-wrap items-center gap-2" data-testid="summarise-measure" key={index}>
            <Select aria-label={t('summarise.measureLabel')} className="min-w-0 flex-1 basis-44"
              onChange={(event) => setMeasure(index, measureWith(event.target.value as MeasureOp, measure))}
              value={measure.op}>
              {offeredOps.map((op) => <option key={op} value={op}>{t(`summarise.option.${op}`)}</option>)}
            </Select>
            {measure.op !== 'count' ? (
              <Select aria-label={t('summarise.measureColumn')} className="min-w-0 flex-1 basis-36"
                onChange={(event) => setMeasure(index, { ...measure, field: event.target.value })}
                value={measure.field ?? ''}>
                {columnsFor(measure.op).map((candidate) => (
                  <option key={candidate.key} value={candidate.key}>{candidate.name}</option>
                ))}
              </Select>
            ) : null}
            <RemoveButton label={t('summarise.removeMeasure')} onPress={() => setMeasure(index, null)} />
          </div>
        ))}
        <div>
          <AddButton onPress={() => update({ ...draft, measures: [...draft.measures, NUMBER_OF_ROWS] })}>
            {t('summarise.addMeasure')}
          </AddButton>
        </div>
      </EditorSection>
    </div>
  )
}
