import type { CommsCustomerImportBatch, CommsCustomerImportMapping } from '@nessie/schemas'
import { useEffect, useId, useState, type FormEvent } from 'react'
import { Trans, useTranslation } from 'react-i18next'

import {
  completeImportMappings, importMappingProblems, importPropertyNeeded, type ImportMappingProblem,
} from '../../../../facades/comms-customer-imports/mapping'
import { newImportPropertyKey } from '../../../../facades/comms-customer-imports/property-key'
import { DataTable, type DataTableColumn } from '../../../shared/DataTable'
import { FormActions } from '../../../shared/FormActions'
import { Input, Select } from '../../../shared/FormControls'

type Column = CommsCustomerImportBatch['columns'][number]
type Destination = CommsCustomerImportMapping['destination']

const link = 'text-[color:var(--lnk)] hover:underline disabled:opacity-50'

const choiceOf = (destination: Destination): string =>
  destination.kind === 'existing' ? `existing:${destination.key}` : destination.kind
const destinationOf = (choice: string): Destination => choice === 'ignore' ? { kind: 'ignore' }
  : choice === 'new' ? { kind: 'new', key: '', label: '' }
    : { kind: 'existing', key: choice.slice('existing:'.length) }
const problemKey = (problem: ImportMappingProblem) =>
  problem.kind === 'needed' || problem.kind === 'twice' ? `${problem.kind}:${problem.field}` : problem.kind

/**
 * Columns: one row a source column — its heading and a value from it — beside
 * the one question the person answers, what the column holds: a field of the
 * CRM, nothing, or a new detail named there. Nothing is saved before
 * Continue, and Continue waits until the columns can be read; what is still
 * missing is said under the table in the person's words.
 */
export const ImportMappingStep = ({ batch, busy, onBack, onChangeSheet, onSave, onSuggest }: {
  batch: CommsCustomerImportBatch
  busy: boolean
  onBack: () => void
  onChangeSheet: () => void
  onSave: (mappings: CommsCustomerImportMapping[]) => Promise<void>
  onSuggest: () => Promise<void>
}) => {
  const { t } = useTranslation('commsCrm')
  const problemsId = useId()
  const [mappings, setMappings] = useState(() => completeImportMappings(batch))
  useEffect(() => { setMappings(completeImportMappings(batch)) }, [batch])
  const problems = importMappingProblems(batch, mappings)
  const change = (column: number, destination: Destination) =>
    setMappings((previous) => previous.map((mapping) => mapping.column === column ? { column, destination } : mapping))
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!busy && problems.length === 0) void onSave(mappings)
  }
  const chosen = new Set(mappings.flatMap(({ destination }) => destination.kind === 'existing' ? [destination.key] : []))
  // A field the CRM cannot take is not offered; one already chosen stays, so the select shows what is saved.
  const fields = batch.properties.filter((property) =>
    (property.writable && property.type !== 'unsupported') || chosen.has(property.key))
  const heading = (column: Column) => column.header.trim() || t('import.unnamedColumn', { number: column.index + 1 })
  const example = (column: Column): string => String(batch.sample.map((row) => row.values[column.index])
    .find((value) => value !== null && value !== undefined && String(value).trim() !== '') ?? '')
  const message = (problem: ImportMappingProblem) => problem.kind === 'needed' || problem.kind === 'twice'
    ? t(`import.mappingErrors.${problem.kind}`, { field: problem.field }) : t(`import.mappingErrors.${problem.kind}`)
  const holds = (column: Column) => {
    const destination = mappings.find((mapping) => mapping.column === column.index)?.destination ?? { kind: 'ignore' as const }
    return (
      <div className="grid gap-2">
        <Select aria-label={t('import.holdsLabel', { column: heading(column) })} disabled={busy}
          onChange={(event) => change(column.index, destinationOf(event.target.value))} value={choiceOf(destination)}>
          {fields.map((property) => (
            <option disabled={!property.writable || property.type === 'unsupported'} key={property.key}
              value={`existing:${property.key}`}>
              {importPropertyNeeded(property) ? `${property.label} · ${t('import.needed')}` : property.label}
            </option>
          ))}
          <option value="ignore">{t('import.leaveOut')}</option>
          <option value="new">{t('import.newDetail')}</option>
        </Select>
        {destination.kind === 'new' ? (
          <Input aria-label={t('import.newDetailLabel', { column: heading(column) })} disabled={busy} maxLength={200}
            onChange={(event) => change(column.index, {
              kind: 'new', label: event.target.value, key: newImportPropertyKey(event.target.value, column.index),
            })}
            placeholder={t('import.newDetailName')} value={destination.label} />
        ) : null}
      </div>
    )
  }
  const columns: DataTableColumn<Column>[] = [
    { key: 'column', header: t('import.column'), width: '30%',
      render: (column) => <span className="block break-words font-medium">{heading(column)}</span> },
    { key: 'example', header: t('import.example'), width: '32%', render: (column) => {
      const value = example(column)
      return value ? <span className="block truncate text-[color:var(--tx2)]" title={value}>{value}</span>
        : <span aria-hidden="true" className="text-[color:var(--tx3)]">—</span>
    } },
    { key: 'holds', header: t('import.holds'), render: holds },
  ]
  const canChangeSheet = batch.sheets.length > 1 || (batch.selection?.headerRow ?? 1) !== 1
  return (
    <form className="grid min-w-0 gap-4" onSubmit={submit}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-2">
        <p className="text-sm text-[color:var(--tx2)]">
          {batch.suggestion.state === 'manual_required' ? (
            <Trans
              components={{ again: <button className={link} disabled={busy} onClick={() => void onSuggest()} type="button" /> }}
              i18nKey="import.columnsFailed"
              ns="commsCrm"
            />
          ) : t('import.columnsIntro')}
        </p>
        {canChangeSheet ? (
          <button className={`${link} text-sm`} disabled={busy} onClick={onChangeSheet} type="button">
            {t('import.changeSheet')}
          </button>
        ) : null}
      </div>
      <DataTable<Column> columns={columns} expandable={false} label={t('import.columnsTable')} layout="fixed"
        rowKey={(column) => String(column.index)} rows={batch.columns} stackBelowSm />
      {problems.length > 0 ? (
        <div className="grid gap-1 text-sm text-[color:var(--tx2)]" id={problemsId} role="status">
          {problems.map((problem) => <p key={problemKey(problem)}>{message(problem)}</p>)}
        </div>
      ) : null}
      <FormActions>
        <button className="admin-button admin-button-secondary" disabled={busy} onClick={onBack} type="button">
          {t('add.review.back')}
        </button>
        <button aria-describedby={problems.length > 0 ? problemsId : undefined}
          className="admin-button admin-button-primary" disabled={busy || problems.length > 0} type="submit">
          {t('add.continue')}
        </button>
      </FormActions>
    </form>
  )
}
