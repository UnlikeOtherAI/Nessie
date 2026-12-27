import { useTranslation } from 'react-i18next'
import { useKnowledgePage } from '../../../facades/knowledge/hooks'
import { versionDownloadPath } from '../../../facades/knowledge/file-hooks'
import { downloadAuthedPath } from '../../../lib/uploads'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { actorKindWord, useActorNames } from '../../shared/ActorName'
import { Dialog } from '../../shared/Dialog'
import { Icon } from '../../primitives/icons/Icon'
import { useSiteAgentDrawer } from '../../../providers/site-agent-context'
import { useKnowledge } from './KnowledgeProvider'
import { KnowledgeVersions } from './KnowledgeVersions'
import { formatVersionAuthor, VersionHistory } from './VersionHistory'

/** One history consumer, mounted in the owning document's overlay layer. */
export const KnowledgeHistoryDialog = () => {
  const { t: tKnowledge } = useTranslation('knowledgeContent')
  const { t: tCommon } = useTranslation('common')
  const resolveActor = useActorNames()
  const siteAgent = useSiteAgentDrawer()
  const { token } = useAuthSession()
  const {
    closeHistory, editor, historyPageId, pageById, restorePending, restoreVersion, selectedSpace,
  } = useKnowledge()
  const fullPage = useKnowledgePage(historyPageId)
  const page = historyPageId ? pageById(historyPageId) : undefined
  if (!page || (editor && selectedSpace?.canWrite)) return null
  const displayedPage = fullPage.data?.id === page.id ? fullPage.data : page
  const revision = displayedPage.revision
  return (
    <Dialog
      description={page.title}
      onClose={closeHistory}
      open
      size={page.kind === 'file' ? 'md' : 'xl'}
      title={tKnowledge('versionHistory')}
      headerActions={siteAgent?.enabled ? (
        <button aria-label={tCommon('siteAgent.chat')} className="admin-button admin-button-secondary !px-2"
          onClick={() => siteAgent.show('chat')} title={tCommon('siteAgent.chat')} type="button">
          <Icon name="message" size="md" />
        </button>
      ) : undefined}
    >
      <KnowledgeVersions pageId={page.id}>
        {(versions) => <VersionHistory
          authorLabel={(version) => formatVersionAuthor(version, resolveActor, (type) => actorKindWord(type, tCommon))}
          canRestore={selectedSpace?.canWrite === true && revision !== undefined}
          onDownload={(version) => void downloadAuthedPath(
            versionDownloadPath(page.id, version.id, version.draftRevision), page.title, token)}
          onRestore={(versionId) => {
            if (revision !== undefined) restoreVersion({ pageId: page.id, versionId, revision })
          }}
          page={displayedPage}
          pending={restorePending}
          versions={versions}
        />}
      </KnowledgeVersions>
    </Dialog>
  )
}
