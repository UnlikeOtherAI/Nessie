import { useCallback, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ConfirmDialog } from '../../shared/ConfirmDialog'
import { draftKey, useDraft } from '../../../hooks/useDraft'
import { readStored, removeStored } from '../../../lib/draft-storage'
import { isCurrentTeamContent, readTeamContentContext } from '../../../lib/team-content-context'
import {
  useAddMessageReaction,
  useDeleteMessage,
  useUpdateMessage,
} from '../../../facades/messages/hooks'
import type { MessageDeleteConsequence } from './message-delete'

/** Give actions a thread only while the surface can post to it. */
export const useChannelMessageActions = (threadId?: string, surfaceId?: string) => {
  const { t } = useTranslation('channels')
  const { mutate: addMessageReaction } = useAddMessageReaction(threadId)
  const { isPending: updatePending, mutateAsync: updateMessage } = useUpdateMessage()
  const { mutate: deleteMessage } = useDeleteMessage(threadId)
  const [editingMessageId, setEditingMessageId] = useState<string | null>(null)
  // The message's stored text: the draft's baseline, so an edit that changes
  // nothing is never persisted and Escape on an untouched row leaves no trace.
  const [editingBaseline, setEditingBaseline] = useState('')
  // Drafts (docs/navigation/overview.md → "Drafts"): an in-progress edit is keyed by the
  // message, so Escape keeps it instead of discarding a person's rewrite.
  const editKey = draftKey('message-edit', editingMessageId)
  const editDraft = useDraft<string>(editKey, { initial: editingBaseline })
  const activeEdit = useRef<string | null>(null)
  useLayoutEffect(() => {
    activeEdit.current = editingMessageId
    return () => { activeEdit.current = null }
  }, [editingMessageId])
  const editingContent = editDraft.draft
  const [pendingDelete, setPendingDelete] = useState<{
    id: string
    consequence?: MessageDeleteConsequence
  } | null>(null)
  const pendingDeleteConsequence = pendingDelete?.consequence
  const activeDelete = useRef(pendingDelete)

  // The drawer can switch agents without switching threads. Returning to a
  // writable surface must not revive controls captured before a switch or revocation.
  const visit = useMemo(() => threadId ? { threadId, surfaceId } : null, [threadId, surfaceId])
  const currentVisit = useRef(visit)
  const canAct = useCallback(() => visit !== null && currentVisit.current === visit, [visit])
  useLayoutEffect(() => {
    currentVisit.current = visit
    activeDelete.current = null
    setPendingDelete(null)
    setEditingMessageId(null)
    return () => { currentVisit.current = null }
  }, [visit])

  const startEdit = useCallback((messageId: string, content: string) => {
    if (!canAct()) return
    setEditingBaseline(content)
    setEditingMessageId(messageId)
  }, [canAct])

  // Closing the editor is not discarding it: the draft stays under this
  // message's key and the next Edit reopens where the person left off.
  const cancelEdit = useCallback(() => {
    setEditingMessageId(null)
  }, [])

  const submitEdit = useCallback(
    async (messageId: string) => {
      if (!threadId || !canAct() || updatePending) return
      if (editingMessageId !== messageId || activeEdit.current !== messageId) return
      const submitted = editDraft.readDraft()
      const next = submitted.trim()
      if (!next) return
      if (next === editingBaseline.trim()) {
        editDraft.clear()
        setEditingMessageId(null)
        return
      }

      const context = readTeamContentContext()
      try {
        await updateMessage({ content: next, messageId, threadId })
      } catch {
        // The mutation reports the failure. Leave the person's edit available to correct or retry.
        return
      }
      if (!isCurrentTeamContent(context)) return
      if (activeEdit.current !== messageId) {
        // useDraft follows the active editor. Only retire this save's own, unchanged stored copy.
        if (editKey && readStored(editKey) === submitted) removeStored(editKey)
        return
      }
      const latest = editDraft.readDraft()
      if (latest !== submitted) {
        // Rebase the local draft too. Even a return to the original text is now an unsaved change.
        setEditingBaseline(next)
        editDraft.clear(next)
        editDraft.setDraft(latest)
        return
      }
      editDraft.clear()
      setEditingMessageId(null)
    },
    [canAct, editDraft, editingBaseline, editingMessageId, editKey, threadId, updateMessage, updatePending],
  )

  // Asking is all this does now. `window.confirm` blocked here and returned the
  // answer inline; a themed dialog cannot, so the delete moved to the one place
  // that runs only after a person has said yes — `performDelete`, wired to the
  // dialog's confirm control and referenced nowhere else.
  const confirmDelete = useCallback((messageId: string, consequence?: MessageDeleteConsequence) => {
    if (!canAct()) return
    const request = { id: messageId, consequence }
    activeDelete.current = request
    setPendingDelete(request)
  }, [canAct])

  const cancelDelete = useCallback(() => {
    if (activeDelete.current !== pendingDelete) return
    activeDelete.current = null
    setPendingDelete(null)
  }, [pendingDelete])

  const performDelete = useCallback(() => {
    if (!canAct() || !pendingDelete || activeDelete.current !== pendingDelete) return
    cancelDelete()
    deleteMessage(pendingDelete.id)
  }, [canAct, cancelDelete, deleteMessage, pendingDelete])

  const addReaction = useCallback(
    (messageId: string, emoji: string) => {
      if (!canAct()) return
      addMessageReaction({ emoji, messageId })
    },
    [addMessageReaction, canAct],
  )

  // The hook owns the pending target, so it owns the dialog. Each consumer
  // renders this node beside its message feed; four copies of the same markup
  // at the four call sites would be the fork Rule zero names.
  const deleteConfirm: ReactNode = (
    <ConfirmDialog
      body={pendingDeleteConsequence === 'announcement'
        ? t('overhaul.deleteAnnouncementConsequences')
        : pendingDeleteConsequence === 'ticket_news'
          ? t('overhaul.deleteTicketCardConsequences')
          : t('overhaul.cannotUndo')}
      confirmLabel={t('overhaul.delete')}
      destructive
      onCancel={cancelDelete}
      onConfirm={performDelete}
      open={Boolean(threadId) && pendingDelete !== null}
      title={t('child.messageDelete.title')}
    />
  )

  return {
    addReaction,
    cancelEdit,
    changeEditingContent: editDraft.setDraft,
    confirmDelete,
    deleteConfirm,
    editingContent,
    editingMessageId,
    startEdit,
    submitEdit,
    updatePending,
  }
}
