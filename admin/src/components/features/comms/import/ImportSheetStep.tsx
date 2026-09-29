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
  const [sheet, setSheet] = useState(batch.selection?.sheet ?? batch.sheets[0]?.name ?? '')
  const [headerRow, setHeaderRow] = useState(String(batch.selection?.headerRow ?? 1))
  const maxRow = batch.sheets.find((row) => row.name === sheet)?.rows ?? 1
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!busy) void onPreview({ sheet, headerRow: Number(headerRow) })
  }
  return (
    <form className="grid gap-4" onSubmit={submit}>
      <FormField label={t('import.sheet')} required>
        <Select disabled={busy} onChange={(event) => setSheet(event.target.value)} value={sheet}>
          {batch.sheets.map((row) => <option key={row.name} value={row.name}>{row.name}</option>)}
        </Select>
      </FormField>
      <FormField help={t('import.headerHelp')} label={t('import.headerRow')} required>
        <Input disabled={busy} max={maxRow} min={1} onChange={(event) => setHeaderRow(event.target.value)}
          required step={1} type="number" value={headerRow} />
      </FormField>
      <FormActions>
        <button className="admin-button admin-button-secondary" disabled={busy} onClick={onBack} type="button">
          {t('import.changeSource')}
        </button>
        <button className="admin-button admin-button-primary" disabled={busy || !sheet} type="submit">
          {t(busy ? 'import.previewing' : 'import.preview')}
        </button>
      </FormActions>
    </form>
  )
}
