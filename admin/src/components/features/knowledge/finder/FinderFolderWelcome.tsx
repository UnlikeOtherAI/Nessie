import { useTranslation } from 'react-i18next'
import { KNOWLEDGE_ICONS, KnowledgeGlyph } from '../knowledge-icons'
import { EmptyState } from '../../../shared/EmptyState'
import { dropZoneLabel } from '../../../shared/DropZoneOverlay'
import { useNavigationLayout } from '../../../../navigation/mobile-shell'

export type FinderFolderWelcomeProps = {
  folderName: string
  empty?: boolean
  onUpload?: () => void
  dropActive?: boolean
  dropCount?: number | null
}

/** The selected folder's next steps, shared by the reading pane and empty phone folders. */
export const FinderFolderWelcome = ({
  folderName, empty = false, onUpload, dropActive = false, dropCount,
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
        action={onUpload ? <button className="admin-button admin-button-primary min-h-11"
          disabled={dropActive} onClick={onUpload} type="button">
            <KnowledgeGlyph icon={KNOWLEDGE_ICONS.cloudUpload} />{t('folderWelcomeUpload')}
          </button> : undefined}>
        <p className="text-balance text-[color:var(--tx2)]">
          {dropActive ? t('folderWelcomeRelease')
            : t(onUpload ? (empty ? (single ? 'folderWelcomeEmptyTouch' : 'folderWelcomeEmpty') : 'folderWelcomeDescription')
              : (empty ? 'folderWelcomeEmptyReadOnly' : 'folderWelcomeReadOnly'))}
        </p>
      </EmptyState>
    </div>
  )
}
