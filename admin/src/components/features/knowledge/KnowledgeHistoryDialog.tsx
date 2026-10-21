import { useTranslation } from 'react-i18next'
import { useKnowledgePage, useKnowledgeVersions } from '../../../facades/knowledge/hooks'
import { versionDownloadPath } from '../../../facades/knowledge/file-hooks'
import { downloadAuthedPath } from '../../../lib/uploads'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { Dialog } from '../../shared/Dialog'
import { useKnowledge } from './KnowledgeProvider'
import { VersionHistory } from './VersionHistory'

/** One history consumer, mounted in the owning document's overlay layer. */
export const KnowledgeHistoryDialog = () => {
  const { t } = useTranslation('knowledgeContent')
  const { token } = useAuthSession()
  const {
    closeHistory, editor, historyPageId, pageById, restorePending, restoreVersion, selectedSpace,
  } = useKnowledge()
  const versions = useKnowledgeVersions(historyPageId)
  const fullPage = useKnowledgePage(historyPageId)
  const page = historyPageId ? pageById(historyPageId) : undefined
  if (!page || (editor && selectedSpace?.canWrite)) return null
  return (
    <Dialog
      description={page.title}
      onClose={closeHistory}
      open
      size={page.kind === 'file' ? 'md' : 'xl'}
      title={t('versionHistory')}
    >
      <VersionHistory
        canRestore={selectedSpace?.canWrite ?? false}
        onDownload={(versionId) => void downloadAuthedPath(versionDownloadPath(page.id, versionId), page.title, token)}
        onRestore={(versionId) => restoreVersion({ pageId: page.id, versionId })}
        page={fullPage.data?.id === page.id ? fullPage.data : page}
        pending={restorePending}
        versions={versions.data ?? []}
      />
    </Dialog>
  )
}
