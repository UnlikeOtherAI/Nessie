import { useTranslation } from 'react-i18next'
import { KNOWLEDGE_ICONS, KnowledgeGlyph } from '../knowledge-icons'
import { FinderNameField, type SubmitName } from './FinderNameField'

export type SubmitFolder = SubmitName
export type SubmitFolderIn = (parentPageId: string | null, name: string) => void | Promise<void>

export const NewFolderRow = ({
  onCancel, onSubmit, pending,
}: {
  onCancel: () => void
  onSubmit: SubmitFolder
  pending: boolean
}) => {
  const { t } = useTranslation('knowledgeFinder')
  return (
    <div className="flex min-h-11 flex-wrap items-center gap-x-2.5 gap-y-1 px-3 py-1" data-finder-new-folder>
      <KnowledgeGlyph
        className="h-4 w-4 flex-shrink-0 text-[color:var(--accent)]"
        fixedWidth
        icon={KNOWLEDGE_ICONS.folder}
      />
      <FinderNameField failure={t('folderCreateFailed')} label={t('folderName')} onCancel={onCancel}
        onSubmit={onSubmit} pending={pending} placeholder={t('folderName')} />
    </div>
  )
}
