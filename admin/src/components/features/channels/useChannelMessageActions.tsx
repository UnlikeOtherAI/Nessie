import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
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

export const useChannelMessageActions = (threadId?: string) => {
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
  useEffect(() => {
    activeEdit.current = editingMessageId
    return () => { activeEdit.current = null }
  }, [editingMessageId])
  const editingContent = editDraft.draft
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null)
  const [pendingDeleteConsequence, setPendingDeleteConsequence] = useState<MessageDeleteConsequence | null>(null)

  // The confirm outlives a channel switch: this hook sits at page level while
  // the dialog renders inside a surface that stays mounted. Without this, a
  // confirm opened in one channel and accepted after switching would delete the
  // id from the NEW thread — window.confirm could not go stale that way because
  // it blocked.
  useEffect(() => {
    setPendingDeleteId(null)
    setEditingMessageId(null)
  }, [threadId])

  const startEdit = useCallback((messageId: string, content: string) => {
    setEditingBaseline(content)
    setEditingMessageId(messageId)
  }, [])

  // Closing the editor is not discarding it: the draft stays under this
  // message's key and the next Edit reopens where the person left off.
  const cancelEdit = useCallback(() => {
    setEditingMessageId(null)
  }, [])

  const submitEdit = useCallback(
    async (messageId: string) => {
      if (!threadId || editingMessageId !== messageId || updatePending) return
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
    [editDraft, editingBaseline, editingMessageId, editKey, threadId, updateMessage, updatePending],
  )

  // Asking is all this does now. `window.confirm` blocked here and returned the
  // answer inline; a themed dialog cannot, so the delete moved to the one place
  // that runs only after a person has said yes — `performDelete`, wired to the
  // dialog's confirm control and referenced nowhere else.
  const confirmDelete = useCallback((messageId: string, consequence?: MessageDeleteConsequence) => {
    setPendingDeleteId(messageId)
    setPendingDeleteConsequence(consequence ?? null)
  }, [])

  const cancelDelete = useCallback(() => {
    setPendingDeleteId(null)
    setPendingDeleteConsequence(null)
  }, [])

  const performDelete = useCallback(() => {
    if (!pendingDeleteId) {
      return
    }
    setPendingDeleteId(null)
    setPendingDeleteConsequence(null)
    deleteMessage(pendingDeleteId)
  }, [deleteMessage, pendingDeleteId])

  const addReaction = useCallback(
    (messageId: string, emoji: string) => {
      addMessageReaction({ emoji, messageId })
    },
    [addMessageReaction],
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
      open={pendingDeleteId !== null}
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
