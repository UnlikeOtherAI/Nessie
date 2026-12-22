import { ApiClientError } from '@nessie/client-core'
import type { ReconcileAgentCoreDocumentBody } from '@nessie/schemas'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useReconcileAgentCoreDocument, useRestoreAgentCoreDocument } from '../../../facades/agents/mutations'
import type { AdminItem, AdminSheet } from '../../../lib/native-admin-presentation'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import type { AgentView } from './AgentDetail'
import { useAgentText } from './AgentFields'

type Decision = { key: string; action: ReconcileAgentCoreDocumentBody['action'] }

export function useAgentInstructions({ t, agent, builtIn, canEdit, documents, form, instructionsReadable }: AgentView) {
  const { t: common, i18n } = useTranslation('common')
  const restore = useRestoreAgentCoreDocument(agent.id)
  const reconcile = useReconcileAgentCoreDocument(agent.id)
  const [choice, choose] = useState<Decision>()
  const open = useOpenRoute()
  const data = documents?.data
  const core = data?.core
  const pending = core?.state === 'draft_pending' ? core : undefined
  const writable = !builtIn && canEdit
  const text = useAgentText(form, !writable, {
    instructions: pending?.files.some(file => file.role === 'identity'),
    style: pending?.files.some(file => file.role === 'working_rules'),
  })
  const items: AdminItem[] = writable ? [...text.identity] : []
  let sheet: AdminSheet | undefined
  if (documents && (documents.isPending || documents.isPlaceholderData)) {
    items.push({ id: 'loading-core', kind: 'loading' })
  } else if (!builtIn && data?.space && !data.space.canRead) {
    items.push({ id: 'no-core', kind: 'notice', label: t('instructions.noDocumentAccess') })
  } else if (core?.state === 'restore_required' && !documents?.isError) {
    items.push({ id: 'restore', kind: 'row', label: t('instructions.restoreTitle'), detail: t('instructions.restoreDescription') })
    for (const file of core.files) items.push({ id: 'restore-' + file.pageId, kind: 'row', label: file.filename,
      detail: t(!core.canRestore ? 'instructions.restoreOwner' : restore.isPending ? 'instructions.restoring'
        : 'instructions.restoreFile'), run: core.canRestore && !restore.isPending ? () => restore.mutate({
        role: file.role, pageId: file.pageId, expectedPublishedVersionId: file.versionId,
      }) : undefined })
    if (restore.isError) items.push({ id: 'restore-error', kind: 'notice', tone: 'danger', label: t('instructions.restoreFailed') })
  } else if (!instructionsReadable) {
    items.push({ id: 'unavailable-core', kind: 'notice', tone: 'danger', label: t('instructions.loadError') },
      { id: 'retry-documents', kind: 'button', label: t('instructions.retry'), run: () => void documents?.refetch() })
  } else {
    if (pending && data?.space?.canRead) {
      const spaceId = data.space.id
      for (const file of pending.files) {
        const { role, pageId, draft, expectedPublishedVersionId } = file
        const allowed = pending.canEdit && writable
        items.push({ id: 'published-' + pageId, kind: 'notice', tone: 'warning', label: t('instructions.published', {
          file: role === 'identity' ? 'AGENTS.md' : 'personality.md', version: file.publishedVersionNumber,
        }) })
        if (!draft || !allowed) items.push({ id: 'owner-' + pageId, kind: 'notice', label: t('instructions.draftOwner') })
        if (!draft) continue
        const revision = draft.draftRevision ?? 0
        const key = [pageId, expectedPublishedVersionId, draft.versionId, revision].join('/')
        const url = '/knowledge-base/spaces/' + spaceId + '/items/' + pageId
        items.push({ id: 'draft-' + pageId, kind: 'row', label: t('instructions.openDraft'),
          detail: t(draft.authorType === 'user' ? 'instructions.userDraft' : 'instructions.agentDraft', {
            version: draft.versionNumber, date: new Date(draft.createdAt).toLocaleString(i18n.language),
          }), run: () => void open(url + '?versionId=' + draft.versionId + '&draftRevision=' + revision) })
        if (!allowed) continue
        for (const action of ['publish_draft', 'keep_published'] as const) {
          const label = action === 'publish_draft' ? t('instructions.useDraft', { version: draft.versionNumber })
            : t('instructions.keepPublished')
          items.push({ id: action + pageId, kind: 'button', label, disabled: reconcile.isPending,
            run: () => choose({ key, action }) })
          if (choice?.key === key && choice.action === action) {
            const close = () => choose(undefined)
            sheet = { title: label, close, items: [
              { id: 'confirm-choice', kind: 'button', label: t('instructions.confirmChoice'), primary: true,
                disabled: reconcile.isPending, run: () => {
                  close()
                  reconcile.mutate({ role, pageId, action, expectedPublishedVersionId,
                    expectedLatestVersionId: draft.versionId, expectedDraftRevision: revision })
                } },
              { id: 'cancel', kind: 'button', label: common('cancel'), run: close },
            ] }
          }
        }
      }
      if (reconcile.isError) {
        const status = reconcile.error instanceof ApiClientError ? reconcile.error.status : undefined
        items.push({ id: 'conflict', kind: 'notice', tone: 'danger', label: status === 403 ? common('forms.forbidden')
          : status === 409 ? t('instructions.changed') : common('forms.actionFailed') })
      }
    }
    if (core?.state === 'long' || pending?.long) items.push({ id: 'long', kind: 'notice', label: t('instructions.longAdvice') })
    items.push(...text.behaviour)
  }
  return { items, sheet }
}
