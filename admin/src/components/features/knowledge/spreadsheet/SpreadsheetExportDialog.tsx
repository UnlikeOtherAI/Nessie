import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Dialog } from '../../../shared/Dialog'
import { Notice } from '../../../primitives/Notice'
import { Select } from '../../../shared/FormControls'
import { FormField } from '../../../shared/FormField'
import { FormError } from '../../../shared/FormActions'
import { useDocumentDownload } from '../useDocumentDownload'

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
  onExport: (input: { format: 'csv' | 'xlsx'; sheet?: number }) => Promise<void>
  open: boolean
  sheets: { index: number; name: string }[]
}) => {
  const { t } = useTranslation('spreadsheet')
  const { t: common } = useTranslation('common')
  const transfer = useDocumentDownload(onExport)
  const [format, setFormat] = useState<'csv' | 'xlsx'>('xlsx')
  const [sheet, setSheet] = useState<number>(sheets[0]?.index ?? 0)
  const selectionMatches = transfer.target?.format === format &&
    (format !== 'csv' || transfer.target.sheet === sheet)

  return (
    <Dialog dismissDisabled={transfer.pending} onClose={onClose} open={open} title={t('exportSpreadsheet')}>
      <div className="grid gap-4 pt-3" data-testid="spreadsheet-export-dialog">
        <FormField label={t('format')}>
          <Select
            disabled={transfer.pending}
            onChange={(event) => setFormat(event.target.value === 'csv' ? 'csv' : 'xlsx')}
            value={format}
          >
            <option value="xlsx">{t('excelWorkbookOption')}</option>
            <option value="csv">{t('csvOption')}</option>
          </Select>
        </FormField>

        {format === 'csv' ? (
          <FormField label={t('sheet')}>
            <Select disabled={transfer.pending} value={String(sheet)}
              onChange={(event) => setSheet(Number(event.target.value))}>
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

        {selectionMatches ? <FormError>{transfer.error}</FormError> : null}
        <div className="flex justify-end gap-2">
          <button className="admin-button admin-button-secondary" disabled={transfer.pending} onClick={onClose} type="button">
            {t('cancel')}
          </button>
          <button
            className="admin-button admin-button-primary"
            data-testid="spreadsheet-export-submit"
            disabled={transfer.pending}
            onClick={() => transfer.download(format === 'csv' ? { format, sheet } : { format }, { onSuccess: onClose })}
            type="button"
          >
            {transfer.pending ? common('attachment.downloading') : t('download')}
          </button>
        </div>
      </div>
    </Dialog>
  )
}
