import type { PendingCoreFile, ReconcileAgentCoreDocumentBody } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import { useReconcileAgentCoreDocument } from '../../../../facades/agents/mutations'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { Notice } from '../../../primitives/Notice'

type Props = { agentId: string; canEdit: boolean; files: PendingCoreFile[]; spaceId: string }

export const AgentCoreDrafts = ({ agentId, canEdit, files, spaceId }: Props) => {
  const { t, i18n } = useTranslation('agentPage')
  const open = useOpenRoute()
  const reconcile = useReconcileAgentCoreDocument(agentId)
  return (
    <Notice tone="warning">
      {files.map(({ role, pageId, expectedPublishedVersionId, publishedVersionNumber, draft }) => {
        const choose = (action: ReconcileAgentCoreDocumentBody['action']) => {
          if (!draft || !canEdit) return
          reconcile.mutate({
            role, pageId, action, expectedPublishedVersionId, expectedLatestVersionId: draft.versionId,
          })
        }
        return (
          <div className="grid gap-2 py-1" key={pageId}>
            <p>{t('instructions.published', {
              file: role === 'identity' ? 'AGENTS.md' : 'personality.md', version: publishedVersionNumber,
            })}</p>
            {draft ? <p>{t(draft.authorType === 'user' ? 'instructions.userDraft' : 'instructions.agentDraft', {
              version: draft.versionNumber,
              date: new Date(draft.createdAt).toLocaleString(i18n.language, { dateStyle: 'medium', timeStyle: 'short' }),
            })}</p> : null}
            {draft && canEdit ? null : <p>{t('instructions.draftOwner')}</p>}
            {draft ? (
              <div className="flex flex-wrap items-center gap-2">
                <button className="admin-button admin-button-secondary" type="button"
                  onClick={() => open(`/knowledge-base/spaces/${spaceId}/items/${pageId}`)}>
                  {t('instructions.openDraft')}
                </button>
                {canEdit ? <>
                  <button className="admin-button admin-button-primary" disabled={reconcile.isPending}
                    type="button" onClick={() => choose('publish_draft')}>{t('instructions.useDraft')}</button>
                  <button className="admin-button admin-button-secondary" disabled={reconcile.isPending}
                    type="button" onClick={() => choose('keep_published')}>{t('instructions.keepPublished')}</button>
                </> : null}
              </div>
            ) : null}
          </div>
        )
      })}
      {reconcile.isError ? <p role="alert">{t('instructions.changed')}</p> : null}
    </Notice>
  )
}
