import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { firstFileOnly, useFileDrop } from '../../../../hooks/useFileDrop'
import { uploadAttachment } from '../../../../lib/uploads'
import { useAuthSession } from '../../../../providers/auth-session-context'
import { Icon } from '../../../primitives/icons'
import { KnowledgeDocumentPicker } from '../../knowledge/KnowledgeDocumentPicker'
import { tableRefusal, tableRefusalMessage } from '../refusals'
import { TablesReadFailed } from '../TablesReadFailed'
import { IMPORT_ACCEPT, importFailureMessage, importFailureSentence, isImportableName } from './import-failure'

type ImportSourceStepProps = {
  /** Why the last file could not be read, in the import's own words. */
  error: unknown
  onRetry: () => void
  maxRows: number
  onUpload: (attachmentId: string) => void
  onDocument: (pageId: string) => void
}

/**
 * Step 1, "Where is the list?": Upload a file (CSV or Excel, a drop zone) or
 * Choose from Documents (spreadsheets and CSV and Excel files).
 * docs/plans/2026-11-17-team-databases/interface.md → "6. Import"
 */
export const ImportSourceStep = ({ error, maxRows, onDocument, onRetry, onUpload }: ImportSourceStepProps) => {
  const { t } = useTranslation('tablesTransfer')
  const { token } = useAuthSession()
  const inputRef = useRef<HTMLInputElement>(null)
  const [uploading, setUploading] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  const upload = async (file: File) => {
    if (!isImportableName(file.name)) {
      setProblem(importFailureSentence('unsupported_file', undefined, maxRows))
      return
    }
    setProblem(null)
    setUploading(true)
    try {
      onUpload((await uploadAttachment(file, token)).id)
    } catch (failure) {
      setProblem(tableRefusalMessage(failure))
    } finally {
      setUploading(false)
    }
  }
  const { dropHandlers, isDragging } = useFileDrop(firstFileOnly((file) => void upload(file)), uploading)
  const shown = problem ?? (error && tableRefusal(error)?.code ? importFailureMessage(error, maxRows) : null)

  return (
    <section aria-labelledby="table-import-source" className="grid gap-4" data-testid="import-source">
      <h2 className="text-lg font-semibold text-[color:var(--tx)]" id="table-import-source">
        {t('import.source.title')}
      </h2>
      {shown ? <p className="text-sm text-[color:var(--danger-text)]" role="alert">{shown}</p>
        : error ? <TablesReadFailed query={{ error, isFetching: uploading, refetch: onRetry }} /> : null}
      <div className="grid gap-4 md:grid-cols-2">
        <div className="grid content-start gap-2">
          <h3 className="text-sm font-semibold text-[color:var(--tx)]">{t('import.source.upload')}</h3>
          <button aria-busy={uploading} className={[
            'flex min-h-40 w-full flex-col items-center justify-center gap-2 rounded-[var(--surface-radius)]',
            'border-2 border-dashed p-6 text-center transition-colors',
            isDragging ? 'border-[color:var(--accent)] bg-[color:var(--overlay)]'
              : 'border-[color:var(--sep)] hover:border-[color:var(--accent)]',
          ].join(' ')} disabled={uploading} onClick={() => inputRef.current?.click()} type="button" {...dropHandlers}>
            <Icon name="upload" />
            <span className="text-sm font-medium text-[color:var(--tx)]">
              {uploading ? t('import.source.uploading') : t('import.source.drop')}
            </span>
          </button>
          <input accept={IMPORT_ACCEPT} aria-label={t('import.source.upload')} className="hidden" onChange={(event) => {
            const file = event.target.files?.[0]
            event.target.value = ''
            if (file) void upload(file)
          }} ref={inputRef} type="file" />
        </div>
        <div className="grid content-start gap-2">
          <h3 className="text-sm font-semibold text-[color:var(--tx)]">{t('import.source.documents')}</h3>
          <KnowledgeDocumentPicker disabled={uploading} label={t('import.source.document')} mode="file"
            spaceLabel={t('import.source.space')}
            onSelect={({ page }) => {
              if (!page) return
              if (page.kind !== 'spreadsheet' && !isImportableName(page.title)) {
                setProblem(importFailureSentence('unsupported_file', undefined, maxRows))
                return
              }
              setProblem(null)
              onDocument(page.id)
            }} />
        </div>
      </div>
    </section>
  )
}

/** "Which sheet?": a workbook with several sheets asks which one holds the list. */
type ImportSheetChoiceProps = { sheets: readonly string[]; onPick: (sheet: string) => void }

export const ImportSheetChoice = ({ onPick, sheets }: ImportSheetChoiceProps) => {
  const { t } = useTranslation('tablesTransfer')
  return (
    <section aria-labelledby="table-import-sheet" className="grid gap-3" data-testid="import-sheet">
      <h2 className="text-lg font-semibold text-[color:var(--tx)]" id="table-import-sheet">
        {t('import.sheet.title')}
      </h2>
      <ul className="grid gap-2 sm:max-w-md">
        {sheets.map((sheet) => (
          <li key={sheet}>
            <button className="flex min-h-11 w-full items-center justify-between gap-3 rounded-[var(--radius-sm)]
              border border-[color:var(--sep)] px-3 text-left text-sm text-[color:var(--tx)]
              hover:bg-[color:var(--overlay-weak)]" onClick={() => onPick(sheet)} type="button">
              <span className="min-w-0 truncate">{sheet}</span>
              <Icon name="chevronRight" size="sm" />
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}
