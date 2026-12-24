import { useTranslation } from 'react-i18next'
import { KNOWLEDGE_ICONS, KnowledgeGlyph } from '../knowledge-icons'
import { EmptyState } from '../../../shared/EmptyState'
import { dropZoneLabel } from '../../../shared/DropZoneOverlay'
import { useNavigationLayout } from '../../../../navigation/mobile-shell'

export type FinderFolderWelcomeProps = {
  folderName: string
  empty?: boolean
  onUpload?: () => void
  onCreateFolder?: () => void
  onCreateDocument?: () => void
  onCreateWebsite?: () => void
  onCreateWireframe?: () => void
  onCreateSpreadsheet?: () => void
  dropActive?: boolean
  dropCount?: number | null
}

/** The selected folder's next steps, shared by the reading pane and empty phone folders. */
export const FinderFolderWelcome = ({
  onCreateWebsite, onCreateWireframe, folderName, empty = false, onUpload, onCreateFolder, onCreateDocument,
  onCreateSpreadsheet,
  dropActive = false, dropCount,
}: FinderFolderWelcomeProps) => {
  const { t } = useTranslation('knowledgeFinder')
  const single = useNavigationLayout() === 'single'
  return (
    <div className="finder-folder-welcome mx-auto my-auto w-full max-w-[608px] px-5 py-8 text-center"
      data-testid="finder-folder-welcome">
      <EmptyState dropActive={dropActive} dropTarget={Boolean(onUpload)}
        illustration={<img alt="" aria-hidden="true" className="h-auto w-full max-w-[340px]"
          data-folder-illustration height={270} src="/illustrations/docs-empty-state.svg" width={360} />}
        title={<h2 className="break-words text-xl font-semibold">
          {dropActive ? dropZoneLabel({ count: dropCount, destination: folderName })
            : (empty ? t('folderWelcomeTitle') : folderName)}
        </h2>}
        hint={onUpload ? t('folderWelcomeFormats') : undefined}
        action={onUpload ? <div className="flex flex-col items-center gap-3"><button className="admin-button admin-button-primary min-h-11"
          disabled={dropActive} onClick={onUpload} type="button">
            <KnowledgeGlyph icon={KNOWLEDGE_ICONS.cloudUpload} />{t('folderWelcomeUpload')}
          </button>
          <div className="flex flex-wrap justify-center gap-2">
            {([
              { label: 'newFolder', icon: KNOWLEDGE_ICONS.folderPlus, onClick: onCreateFolder },
              { label: 'newDocument', icon: KNOWLEDGE_ICONS.fileText, onClick: onCreateDocument },
              { label: 'newWebsite', icon: KNOWLEDGE_ICONS.penTool, onClick: onCreateWebsite },
              { label: 'newWireframe', icon: KNOWLEDGE_ICONS.fileText, onClick: onCreateWireframe },
              { label: 'newSpreadsheet', icon: KNOWLEDGE_ICONS.spreadsheet, onClick: onCreateSpreadsheet },
            ] as const).filter((action) => action.onClick).map((action) => (
              <button className="admin-button admin-button-secondary min-h-11 min-w-40 sm:min-w-0" disabled={dropActive}
                key={action.label} onClick={action.onClick} type="button">
                <KnowledgeGlyph icon={action.icon} />{t(action.label)}
              </button>
            ))}
          </div>
        </div> : undefined}>
        <p className="text-balance text-[color:var(--tx2)]">
          {dropActive ? t('folderWelcomeRelease')
            : t(onUpload ? (empty ? (single ? 'folderWelcomeEmptyTouch' : 'folderWelcomeEmpty') : 'folderWelcomeDescription')
              : (empty ? 'folderWelcomeEmptyReadOnly' : 'folderWelcomeReadOnly'))}
        </p>
      </EmptyState>
    </div>
  )
}
