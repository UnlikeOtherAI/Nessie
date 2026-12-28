import { useTranslation } from 'react-i18next'
import { useKnowledgePage } from '../../../facades/knowledge/hooks'
import { versionDownloadPath } from '../../../facades/knowledge/file-hooks'
import { downloadAuthedPath } from '../../../lib/uploads'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { actorKindWord, useActorNames } from '../../shared/ActorName'
import { Dialog } from '../../shared/Dialog'
import { QueryState } from '../../shared/QueryState'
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
    closeHistory, editor, historyPageId, restorePending, restoreVersion, selectedSpace,
  } = useKnowledge()
  const fullPage = useKnowledgePage(historyPageId)
  if (!historyPageId || (editor && selectedSpace?.canWrite)) return null
  // A directory summary omits the body. Comparing against it shows every
  // word as removed and can offer Restore before the current version loads.
  const page = fullPage.data
  if (fullPage.isError || !page || page.id !== historyPageId) return (
    <Dialog onClose={closeHistory} open title={tKnowledge('versionHistory')}>
      <QueryState errorLabel={tKnowledge('versionHistoryFailed')} loadingLabel={tCommon('loading')}
        query={{ isLoading: fullPage.isPending, isError: !fullPage.isPending, refetch: fullPage.refetch }}>
        {() => null}
      </QueryState>
    </Dialog>
  )
  const revision = page.revision
  const canRestore = selectedSpace?.id === page.spaceId && selectedSpace.canWrite === true
    && !page.publishedReadOnly && revision !== undefined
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
          canRestore={canRestore}
          onDownload={(version) => downloadAuthedPath(
            versionDownloadPath(page.id, version.id, version.draftRevision), page.title, token)}
          onRestore={(versionId) => {
            if (canRestore) restoreVersion({ pageId: page.id, versionId, revision })
          }}
          page={page}
          pending={restorePending}
          versions={versions}
        />}
      </KnowledgeVersions>
    </Dialog>
  )
}
