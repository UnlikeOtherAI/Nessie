import { useTranslation } from 'react-i18next'
import { TABLE_DEFAULT_LIMITS } from '@nessie/schemas'
import { Skeleton } from '../../../primitives/Skeleton'
import { useTable, useTablesList } from '../api'
import { TablesReadFailed } from '../TablesReadFailed'
import { useImportAddress } from './import-address'
import { importFailureMessage } from './import-failure'
import { ImportColumnsStep } from './ImportColumnsStep'
import { ImportIntoStep } from './ImportIntoStep'
import { ImportProgressStep } from './ImportProgressStep'
import { ImportSheetChoice, ImportSourceStep } from './ImportSourceStep'
import { useImportPreview } from './useImportPreview'

/**
 * Import, `/tables/import`: four steps a person would say out loud. Where is
 * the list? · Check the columns · Importing… · Done. Every step is in the
 * address: the source and its sheet, the table the rows go into (`?into=`),
 * and once started the import, so a reload lands where the person was.
 * docs/plans/2026-11-17-team-databases/interface.md → "6. Import"
 */
export const TableImportFlow = ({ intoTableId }: { intoTableId: string | null }) => {
  const { t } = useTranslation('tablesTransfer')
  const address = useImportAddress()
  // A resumed import names its own destination. Never replay its source or an old ?into=.
  const into = useTable(address.importId ? undefined : intoTableId ?? undefined)
  const list = useTablesList(!intoTableId && !address.importId)
  // The row limit the too-many-rows sentence names: the table's, else the team's; the shipped default until read.
  const maxRows = into.data?.limits.maxRows ?? list.data?.limits.maxRows ?? TABLE_DEFAULT_LIMITS.maxRows
  const preview = useImportPreview(address.importId || (intoTableId && !into.isSuccess) ? null : address.source)

  if (address.importId) return <ImportProgressStep importId={address.importId} maxRows={maxRows} />
  if (intoTableId && into.isError) return <TablesReadFailed query={into} />
  if (intoTableId && !into.data) return <Skeleton variant="list" />
  const chooseSource = (error: string | null) => (
    <ImportSourceStep error={error} maxRows={maxRows}
      onDocument={(pageId) => address.set({ document: pageId, upload: null, sheet: null })}
      onUpload={(attachmentId) => address.set({ upload: attachmentId, document: null, sheet: null })} />
  )
  if (!address.source) return chooseSource(null)
  if (preview.error) return chooseSource(importFailureMessage(preview.error, maxRows))
  const proposal = preview.proposal
  if (!proposal) {
    return (
      <div className="grid gap-3" role="status">
        <p className="text-sm text-[color:var(--tx2)]">{t('import.source.reading')}</p>
        <Skeleton variant="list" />
      </div>
    )
  }
  if (proposal.sheets.length > 1 && !address.sheet) {
    return <ImportSheetChoice onPick={(sheet) => address.set({ sheet })} sheets={proposal.sheets} />
  }
  const started = (importId: string) => address.set({ import: importId, upload: null, document: null, sheet: null,
    headings: null })
  const headings = (firstRowIsHeadings: boolean) => address.set({ headings: firstRowIsHeadings ? null : 'no' })
  const source = address.source
  return into.data
    ? <ImportIntoStep detail={into.data} key={preview.key} onHeadings={headings} onStarted={started} proposal={proposal}
      source={source} />
    : <ImportColumnsStep key={preview.key} maxRows={maxRows} onHeadings={headings} onStarted={started}
      proposal={proposal} source={source} />
}
