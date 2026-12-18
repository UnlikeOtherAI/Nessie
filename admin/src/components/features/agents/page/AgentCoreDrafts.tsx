import { ApiClientError } from '@nessie/client-core'
import type { PendingCoreFile, ReconcileAgentCoreDocumentBody } from '@nessie/schemas'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useReconcileAgentCoreDocument } from '../../../../facades/agents/mutations'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { Notice } from '../../../primitives/Notice'

type Props = { agentId: string; canEdit: boolean; files: PendingCoreFile[]; spaceId: string }
type Action = ReconcileAgentCoreDocumentBody['action']

const DraftDecision = ({ agentId, canEdit, file, spaceId }: Omit<Props, 'files'> & { file: PendingCoreFile }) => {
  const { t, i18n } = useTranslation('agentPage')
  const { t: common } = useTranslation('common')
  const open = useOpenRoute()
  const reconcile = useReconcileAgentCoreDocument(agentId)
  const [choice, setChoice] = useState<Action>()
  const { role, pageId, expectedPublishedVersionId, publishedVersionNumber, draft } = file
  const choose = (action: Action) => {
    if (!draft || !canEdit) return
    reconcile.mutate({
      role, pageId, action, expectedPublishedVersionId, expectedLatestVersionId: draft.versionId,
      expectedDraftRevision: draft.draftRevision ?? 0,
    })
    setChoice(undefined)
  }
  const status = reconcile.error instanceof ApiClientError ? reconcile.error.status : undefined
  const useDraft = t('instructions.useDraft', { version: draft?.versionNumber })
  const keep = t('instructions.keepPublished')
  return (
    <div className="grid gap-2 py-1">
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
            onClick={() => open(`/knowledge-base/spaces/${spaceId}/items/${pageId}?versionId=${draft.versionId}&draftRevision=${draft.draftRevision ?? 0}`)}>
            {t('instructions.openDraft')}
          </button>
          {canEdit && (choice ? <>
            <strong>{choice === 'publish_draft' ? useDraft : keep}?</strong>
            <button className="admin-button admin-button-primary" disabled={reconcile.isPending}
              type="button" onClick={() => choose(choice)}>{t('instructions.confirmChoice')}</button>
            <button className="admin-button admin-button-secondary" type="button"
              onClick={() => setChoice(undefined)}>{common('cancel')}</button>
          </> : <>
            <button className="admin-button admin-button-primary" disabled={reconcile.isPending}
              type="button" onClick={() => setChoice('publish_draft')}>{useDraft}</button>
            <button className="admin-button admin-button-secondary" disabled={reconcile.isPending}
              type="button" onClick={() => setChoice('keep_published')}>{keep}</button>
          </>)}
        </div>
      ) : null}
      {reconcile.isError && !choice ? <p role="alert">
        {status === 403 ? common('forms.forbidden') : status === 409 ? t('instructions.changed') : <>
          {common('forms.actionFailed')}{' '}
          {canEdit && draft && reconcile.variables ? <button type="button" className="underline"
            onClick={() => choose(reconcile.variables.action)}>{common('retry')}</button> : null}
        </>}
      </p> : null}
    </div>
  )
}

export const AgentCoreDrafts = ({ files, ...props }: Props) => (
  <Notice tone="warning">
    {files.map(file => (
      <DraftDecision {...props} file={file}
        key={`${props.agentId}:${file.pageId}:${file.expectedPublishedVersionId}:${file.draft?.versionId}:${file.draft?.draftRevision}:${props.canEdit}`} />
    ))}
  </Notice>
)
