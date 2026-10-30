import { useTranslation } from 'react-i18next'
import { KNOWLEDGE_ICONS, KnowledgeGlyph } from '../knowledge-icons'
import { EmptyState } from '../../../shared/EmptyState'
import { useNavigationLayout } from '../../../../navigation/mobile-shell'

export type FinderFolderWelcomeProps = {
  folderName: string
  empty?: boolean
  onUpload?: () => void
  onImportSpreadsheet?: () => void
}

/** The selected folder's next steps, shared by the reading pane and empty phone folders. */
export const FinderFolderWelcome = ({
  folderName, empty = false, onUpload, onImportSpreadsheet,
}: FinderFolderWelcomeProps) => {
  const { t } = useTranslation('knowledgeFinder')
  const single = useNavigationLayout() === 'single'
  return (
    <div className="mx-auto flex w-full max-w-xl flex-col items-center px-5 py-10 text-center"
      data-testid="finder-folder-welcome">
      <div aria-hidden="true" className="mb-6 flex h-28 w-28 items-center justify-center rounded-full bg-[color:var(--accent-soft)]"
        data-folder-illustration>
        <KnowledgeGlyph className="h-12 w-12 text-[color:var(--accent)]" icon={KNOWLEDGE_ICONS.folder} />
      </div>
      <h2 className="max-w-full break-words text-xl font-semibold text-[color:var(--tx)]">{folderName}</h2>
      <p className="mt-2 max-w-md text-sm leading-6 text-[color:var(--tx2)]">
        {t(onUpload ? (empty ? 'folderWelcomeEmpty' : 'folderWelcomeDescription') : 'folderWelcomeReadOnly')}
      </p>
      {onUpload ? (
        <EmptyState className="mt-6 w-full" title={t(single ? 'folderWelcomeAdd' : 'folderWelcomeDrop')}
          action={<button className="admin-button admin-button-primary" onClick={onUpload} type="button">
            <KnowledgeGlyph icon={KNOWLEDGE_ICONS.cloudUpload} />{t('folderWelcomeUpload')}
          </button>}>
          {t('folderWelcomeFormats')}
        </EmptyState>
      ) : null}
      {onImportSpreadsheet ? (
        <div className="mt-6 max-w-sm">
          <button className="admin-button admin-button-secondary" onClick={onImportSpreadsheet} type="button">
            <KnowledgeGlyph icon={KNOWLEDGE_ICONS.spreadsheet} />{t('folderWelcomeImport')}
          </button>
          <p className="mt-2 text-xs leading-5 text-[color:var(--tx3)]">{t('folderWelcomeImportHint')}</p>
        </div>
      ) : null}
    </div>
  )
}
