import type { CommsCustomerImportBatch, CommsCustomerImportSelection } from '@nessie/schemas'
import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'

import { FormActions } from '../../../shared/FormActions'
import { Input, Select } from '../../../shared/FormControls'
import { FormField } from '../../../shared/FormField'

export const ImportSheetStep = ({ batch, busy, onBack, onPreview }: {
  batch: CommsCustomerImportBatch
  busy: boolean
  onBack: () => void
  onPreview: (selection: CommsCustomerImportSelection) => Promise<void>
}) => {
  const { t } = useTranslation('commsCrm')
  const { t: commonT } = useTranslation('common')
  const [sheet, setSheet] = useState(batch.selection?.sheet ?? batch.sheets[0]?.name ?? '')
  const [headerRow, setHeaderRow] = useState(String(batch.selection?.headerRow ?? 1))
  const [fieldErrors, setFieldErrors] = useState<{ sheet?: string; headerRow?: string }>({})
  const maxRow = batch.sheets.find((row) => row.name === sheet)?.rows ?? 1
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    const value = Number(headerRow)
    const errors = {
      ...(!sheet ? { sheet: commonT('required') } : {}),
      ...(!headerRow.trim() ? { headerRow: commonT('required') }
        : !Number.isInteger(value) || value < 1 || value > maxRow
          ? { headerRow: t('import.headerInvalid', { max: maxRow }) } : {}),
    }
    setFieldErrors(errors)
    if (!Object.keys(errors).length) void onPreview({ sheet, headerRow: value })
  }
  return (
    <form className="grid gap-4" noValidate onSubmit={submit}>
      <FormField error={fieldErrors.sheet} label={t('import.sheet')} required>
        <Select disabled={busy} onChange={(event) => {
          setSheet(event.target.value)
          setFieldErrors((current) => ({ ...current, sheet: undefined }))
        }} required value={sheet}>
          {batch.sheets.map((row) => <option key={row.name} value={row.name}>{row.name}</option>)}
        </Select>
      </FormField>
      <FormField error={fieldErrors.headerRow} help={t('import.headerHelp')} label={t('import.headerRow')} required>
        <Input disabled={busy} max={maxRow} min={1} onChange={(event) => {
          setHeaderRow(event.target.value)
          setFieldErrors((current) => ({ ...current, headerRow: undefined }))
        }}
          required step={1} type="number" value={headerRow} />
      </FormField>
      <FormActions>
        <button className="admin-button admin-button-secondary" disabled={busy} onClick={onBack} type="button">
          {t('add.review.back')}
        </button>
        <button className="admin-button admin-button-primary" disabled={busy} type="submit">
          {t('add.continue')}
        </button>
      </FormActions>
    </form>
  )
}
