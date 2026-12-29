import { ApiClientError } from '@nessie/client-core'
import { CONVERSATION_TITLE_MAX_CHARS, type AgentConversationRecord } from '@nessie/schemas'
import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { useRenameThread } from '../../../facades/threads/conversation'
import { conversationDisplayTitle } from '../../../facades/agents/conversations/conversation-presentation'
import { canSaveConversationTitle, type ConversationTitleEditor } from './rename-conversation'

type TitleDraft = { threadId: string; value: string }
type TitleSave = { title: string; result: Promise<AgentConversationRecord> }

/**
 * Renaming the open conversation in its own title (docs/standards/design-system.md
 * → "A one-field rename is inline"): Rename turns the header's title into a
 * field holding the name, Enter or leaving it saves, Escape keeps the name it
 * had. A title that is empty or unchanged saves nothing.
 *
 * The refusals are the server's, rendered rather than pre-empted: a viewer who
 * is neither the starter nor a channel manager gets 403, a thread that has
 * gone gets 404, and a room's General thread gets 400 `THREAD_TITLE_FIXED`.
 * Each is said under the title, which stays a field with the typed name in it;
 * so is a rename that never reached the server.
 */
export const useConversationTitleEdit = (conversation: AgentConversationRecord | null) => {
  const { t } = useTranslation('channels')
  const { mutateAsync: renameThread } = useRenameThread()
  const [draft, setDraft] = useState<TitleDraft | null>(null)
  const [error, setError] = useState<string | null>(null)
  // The field as typed, read when it is finished: an Escape, or a field that
  // has already been saved and closed, leaves nothing for a late blur to send.
  const typed = useRef<TitleDraft | null>(null)
  const saves = useRef(new Map<string, TitleSave>())
  const [field, setField] = useState<HTMLInputElement | null>(null)
  const engaged = useRef(false)
  const current = conversation ? conversationDisplayTitle(conversation) : ''

  const change = (value: string) => {
    if (!conversation) return
    engaged.current = true
    typed.current = { threadId: conversation.id, value }
    setDraft(typed.current)
    setError(null)
  }
  const stop = useCallback(() => {
    engaged.current = false
    typed.current = null
    setDraft(null)
    setError(null)
  }, [])
  const commit = async () => {
    const submitted = typed.current
    if (!submitted || submitted.threadId !== conversation?.id) return
    engaged.current = false
    const { threadId, value } = submitted
    const title = value.trim()
    // Enter can be followed by blur or another edit before the first PATCH
    // returns. Share an identical save and order distinct saves within this chat.
    let save = saves.current.get(threadId)
    if (save?.title !== title) {
      const previous = save
      if (!canSaveConversationTitle({ current: previous?.title ?? current, next: title })) return stop()
      const send = () => renameThread({ threadId, title })
      save = { title, result: previous ? previous.result.then(send, send) : send() }
      saves.current.set(threadId, save)
    }
    setError(null)
    try {
      await save.result
      if (typed.current === submitted) stop()
    } catch (cause) {
      if (typed.current !== submitted) return
      setError(cause instanceof ApiClientError
        ? formErrorMessage(cause, t('child.rename.failed'))
        : t('child.rename.offline'))
    } finally {
      if (saves.current.get(threadId) === save) saves.current.delete(threadId)
    }
  }

  // An assistive activation can open another control without moving focus.
  // Count it and a real blur as one exit, even if the save fails immediately.
  const leave = () => { if (engaged.current) void commit() }
  const exitOnActivation = useEffectEvent(leave)
  useEffect(() => {
    if (!field) return
    const doc = field.ownerDocument
    const enter = () => { engaged.current = true }
    const activate = (event: MouseEvent) => {
      if (event.composedPath().includes(field)) enter()
      else if (event.detail === 0) exitOnActivation()
    }
    field.addEventListener('focus', enter)
    doc.addEventListener('click', activate, true)
    return () => {
      field.removeEventListener('focus', enter)
      doc.removeEventListener('click', activate, true)
    }
  }, [field])

  const editing: ConversationTitleEditor | null = draft && draft.threadId === conversation?.id ? {
    ariaLabel: t('child.rename.headerTitle'),
    autoFocus: true,
    error,
    inputRef: setField,
    maxLength: CONVERSATION_TITLE_MAX_CHARS,
    onBlur: leave,
    onCancel: stop,
    onChange: change,
    onCommit: () => void commit(),
    placeholder: current,
    value: draft.value,
  } : null
  const start = () => change(current)
  /** Leaving the conversation ends a rename that was not finished. */
  return { cancel: stop, editing, start }
}
