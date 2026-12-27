import type { ReactNode } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import type { TableImportProposal } from '@nessie/schemas'
import { useNavigationLayout } from '../../../../navigation/mobile-shell'
import { CatalogueSearchInput } from '../../../shared/catalogue/CatalogueSearchInput'
import { InlineSwitch } from '../../../shared/InlineSwitch'
import { formatCount } from '../present'

/** "We read 4,340 rows and 147 columns from Venues master.xlsx." */
export const ImportReadLine = ({ proposal }: { proposal: TableImportProposal }) => {
  const { t } = useTranslation('tablesTransfer')
  const rows = proposal.rowCount
  const columns = proposal.columns.length
  return (
    <p className="text-sm text-[color:var(--tx2)]" data-testid="import-read">
      <Trans components={{ strong: <strong className="font-semibold text-[color:var(--tx)]" />, em: <em /> }}
        i18nKey="import.columns.read" ns="tablesTransfer" values={{
          file: proposal.source.name,
          rows: t('import.rowCount', { count: rows, formatted: formatCount(rows) }),
          columns: t('import.columnCount', { count: columns, formatted: formatCount(columns) }),
        }} />
    </p>
  )
}

/**
 * "The first row is the headings", on by default. Turning it off reads the
 * file again with its first row as data, and the columns named by place.
 */
export const ImportHeadingsSwitch = ({ checked, disabled, onChange }: {
  checked: boolean
  disabled: boolean
  onChange: (on: boolean) => void
}) => {
  const { t } = useTranslation('tablesTransfer')
  return (
    <div data-testid="import-headings">
      <InlineSwitch checked={checked} disabled={disabled} label={t('import.columns.firstRowIsHeadings')}
        onChange={onChange} />
    </div>
  )
}

/** "Column 3" in the person's language: a column's name in a file without a heading row. */
export const usePlaceName = (): ((number: number) => string) => {
  const { t } = useTranslation('tablesTransfer')
  return (number) => t('import.columns.placeName', { number: formatCount(number) })
}

/** Find a column, and the count of columns that will be imported. */
export const ImportColumnTools = ({ children, find, included, onFind, total }: {
  children?: ReactNode
  find: string
  included: number
  onFind: (text: string) => void
  total: number
}) => {
  const { t } = useTranslation('tablesTransfer')
  return (
    <div className="flex flex-wrap items-center gap-2">
      {children}
      <div className="min-w-0 flex-1 basis-48 sm:max-w-64">
        <CatalogueSearchInput ariaLabel={t('import.columns.find')} clearLabel={t('import.columns.clearFind')}
          onChange={onFind} placeholder={t('import.columns.find')} testIdPrefix="import-columns" value={find} />
      </div>
      <span aria-live="polite" className="text-sm text-[color:var(--tx2)]" data-testid="import-count">
        <Trans components={{ strong: <strong className="font-semibold text-[color:var(--tx)]" /> }} count={total}
          i18nKey="import.columns.count" ns="tablesTransfer"
          values={{ count: total, formatted: formatCount(total), shown: formatCount(included) }} />
      </span>
    </div>
  )
}

/** Whether a column matches Find a column: its heading or its new name, whatever the capitals. */
export const matchesFind = (find: string, ...names: string[]): boolean => {
  const wanted = find.trim().toLocaleLowerCase()
  return !wanted || names.some((name) => name.toLocaleLowerCase().includes(wanted))
}

/** A phone lists the columns as cards. */
export const useCardList = (): boolean => useNavigationLayout() === 'single'
