import type { CommsCustomerImportBatch, CommsCustomerImportMapping } from '@nessie/schemas'
import { useEffect, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'

import { completeImportMappings, importMappingProblem } from '../../../../facades/comms-customer-imports/mapping'
import { newImportPropertyKey } from '../../../../facades/comms-customer-imports/property-key'
import { Notice } from '../../../primitives/Notice'
import { DataTable, type DataTableColumn } from '../../../shared/DataTable'
import { FormActions, FormError } from '../../../shared/FormActions'
import { Input, Select } from '../../../shared/FormControls'
import { FormField } from '../../../shared/FormField'

type SampleRow = { ordinal: number; values: CommsCustomerImportBatch['sample'][number]['values']; mapping?: boolean }

export const ImportMappingStep = ({ batch, busy, onBack, onSave, onSuggest }: {
  batch: CommsCustomerImportBatch
  busy: boolean
  onBack: () => void
  onSave: (mappings: CommsCustomerImportMapping[]) => Promise<void>
  onSuggest: () => Promise<void>
}) => {
  const { t } = useTranslation('commsCrm')
  const [mappings, setMappings] = useState(() => completeImportMappings(batch))
  const [error, setError] = useState('')
  useEffect(() => { setMappings(completeImportMappings(batch)); setError('') }, [batch])
  const change = (column: number, destination: CommsCustomerImportMapping['destination']) =>
    setMappings((previous) => previous.map((mapping) => mapping.column === column ? { column, destination } : mapping))
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    const problem = importMappingProblem(batch, mappings)
    if (problem) { setError(`import.mappingErrors.${problem}`); return }
    setError('')
    void onSave(mappings)
  }
  const required = batch.properties.filter((property) => property.isName || (property.required && !property.hasDefault))
  const mappingCell = (column: CommsCustomerImportBatch['columns'][number]) => {
    const destination = mappings.find((mapping) => mapping.column === column.index)?.destination ?? { kind: 'ignore' as const }
    const heading = column.header || t('import.unnamedColumn', { number: column.index + 1 })
    return (
      <div className="grid min-w-48 gap-2">
        <FormField label={t('import.mapColumn', { number: column.index + 1, header: heading })}>
          <Select disabled={busy} onChange={(event) => {
            const value = event.target.value
            change(column.index, value === 'ignore' ? { kind: 'ignore' }
              : value === 'new' ? { kind: 'new', key: '', label: '' }
                : { kind: 'existing', key: value.slice('existing:'.length) })
          }} size="compact" value={destination.kind === 'existing' ? `existing:${destination.key}` : destination.kind}>
            <option value="ignore">{t('import.ignore')}</option>
            {batch.properties.map((property) => (
              <option disabled={!property.writable || property.type === 'unsupported'} key={property.key} value={`existing:${property.key}`}>
                {property.label}{property.required && !property.hasDefault ? ` · ${t('import.required')}` : ''}
                {!property.writable ? ` · ${t('import.readOnly')}` : ''}
                {property.type === 'unsupported' ? ` · ${t('import.unsupportedType')}` : ''}
              </option>
            ))}
            <option value="new">{t('import.newProperty')}</option>
          </Select>
        </FormField>
        {destination.kind === 'new' ? (
          <>
            <FormField label={t('import.propertyLabel', { number: column.index + 1 })} required>
              <Input disabled={busy} maxLength={200} onChange={(event) => change(column.index, {
                ...destination, label: event.target.value, key: newImportPropertyKey(event.target.value, column.index),
              })}
                size="compact" value={destination.label} />
            </FormField>
          </>
        ) : null}
      </div>
    )
  }
  const columns: DataTableColumn<SampleRow>[] = [
    { key: 'ordinal', header: t('import.sourceRow'), render: (row) => row.mapping ? t('import.destination') : row.ordinal },
    ...batch.columns.map((column) => ({
      key: String(column.index), header: column.header || t('import.unnamedColumn', { number: column.index + 1 }),
      render: (row: SampleRow) => row.mapping ? mappingCell(column) : (
        <span className="block max-w-72 whitespace-pre-wrap break-words">{String(row.values[column.index] ?? '')}</span>
      ),
    })),
  ]
  return (
    <form className="grid min-w-0 gap-4" onSubmit={submit}>
      {batch.suggestion.state === 'suggested' ? (
        <Notice role="status" tone="info">{t('import.suggested')}</Notice>
      ) : batch.suggestion.state === 'manual_required' ? (
        <Notice role="alert" tone="warning">{t('import.modelFailed')}</Notice>
      ) : <p className="text-sm text-[color:var(--tx3)]">{t('import.manualMapping')}</p>}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-[color:var(--tx2)]">{t('import.requiredProperties', { properties: required.map((row) => row.label).join(', ') })}</p>
        <button className="admin-button admin-button-secondary admin-button-compact" disabled={busy}
          onClick={() => void onSuggest()} type="button">{t('import.retrySuggestion')}</button>
      </div>
      <DataTable<SampleRow> columns={columns} expandable={false} label={t('import.sample')}
        minWidth={`${(batch.columns.length + 1) * 210}px`} rowKey={(row) => row.mapping ? 'mapping' : String(row.ordinal)}
        rows={[{ ordinal: 0, values: [], mapping: true }, ...batch.sample]} />
      <p className="text-xs text-[color:var(--tx3)]">{t('import.newPropertyTiming')}</p>
      <FormError>{error ? t(error) : undefined}</FormError>
      <FormActions>
        <button className="admin-button admin-button-secondary" disabled={busy} onClick={onBack} type="button">
          {t('import.changeSheet')}
        </button>
        <button className="admin-button admin-button-primary" disabled={busy} type="submit">
          {t(busy ? 'import.saving' : 'import.review')}
        </button>
      </FormActions>
    </form>
  )
}
