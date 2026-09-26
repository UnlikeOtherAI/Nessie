import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Dialog } from '../../../shared/Dialog'
import { Notice } from '../../../primitives/Notice'
import { Select } from '../../../shared/FormControls'
import { FormField } from '../../../shared/FormField'

/**
 * Export. Two formats, and the one sentence a person needs before they send the
 * file to somebody: **an xlsx carries the hidden rows a filter produced, but not
 * the filter itself.** IronCalc 0.8 has no autofilter object to write, so the
 * receiver opens a workbook with rows mysteriously missing unless they are told.
 * Saying it here is cheaper than the support conversation.
 */
export const SpreadsheetExportDialog = ({
  filtered,
  onClose,
  onExport,
  open,
  sheets,
}: {
  /** The active sheet carries a filter, so the xlsx caveat applies. */
  filtered: boolean
  onClose: () => void
  onExport: (input: { format: 'csv' | 'xlsx'; sheet?: number }) => void
  open: boolean
  sheets: { index: number; name: string }[]
}) => {
  const { t } = useTranslation('spreadsheet')
  const [format, setFormat] = useState<'csv' | 'xlsx'>('xlsx')
  const [sheet, setSheet] = useState<number>(sheets[0]?.index ?? 0)

  return (
    <Dialog onClose={onClose} open={open} title={t('exportSpreadsheet')}>
      <div className="grid gap-4 pt-3" data-testid="spreadsheet-export-dialog">
        <FormField label={t('format')}>
          <Select
            onChange={(event) => setFormat(event.target.value === 'csv' ? 'csv' : 'xlsx')}
            value={format}
          >
            <option value="xlsx">{t('excelWorkbookOption')}</option>
            <option value="csv">{t('csvOption')}</option>
          </Select>
        </FormField>

        {format === 'csv' ? (
          <FormField label={t('sheet')}>
            <Select onChange={(event) => setSheet(Number(event.target.value))} value={String(sheet)}>
              {sheets.map((entry) => (
                <option key={entry.index} value={entry.index}>{entry.name}</option>
              ))}
            </Select>
          </FormField>
        ) : null}

        {format === 'xlsx' && filtered ? (
          <Notice size="sm" tone="warning">
            {t('filteredExportWarning')}
          </Notice>
        ) : null}

        <div className="flex justify-end gap-2">
          <button className="admin-button admin-button-secondary" onClick={onClose} type="button">
            {t('cancel')}
          </button>
          <button
            className="admin-button admin-button-primary"
            data-testid="spreadsheet-export-submit"
            onClick={() => onExport(format === 'csv' ? { format, sheet } : { format })}
            type="button"
          >
            {t('download')}
          </button>
        </div>
      </div>
    </Dialog>
  )
}
