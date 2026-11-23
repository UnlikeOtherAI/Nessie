import { ApiClientError } from '@nessie/client-core'
import { CONVERSATION_TITLE_MAX_CHARS, type AgentConversationRecord } from '@nessie/schemas'
import { useCallback, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { useRenameThread } from '../../../facades/threads/hooks'
import { conversationDisplayTitle } from '../../../facades/agents/conversations/conversation-presentation'
import { canSaveConversationTitle, type ConversationTitleEditor } from './rename-conversation'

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
  const { isPending, mutateAsync: renameThread } = useRenameThread()
  const [value, setValue] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  // The field as typed, read when it is finished: an Escape, or a field that
  // has already been saved and closed, leaves nothing for a late blur to send.
  const typed = useRef<string | null>(null)
  const current = conversation ? conversationDisplayTitle(conversation) : ''

  const stop = useCallback(() => {
    typed.current = null
    setValue(null)
    setError(null)
  }, [])
  const commit = async () => {
    const next = typed.current
    if (next === null || !conversation || isPending) return
    if (!canSaveConversationTitle({ current, next, pending: false })) return stop()
    setError(null)
    try {
      await renameThread({ threadId: conversation.id, title: next.trim() })
      stop()
    } catch (cause) {
      setError(cause instanceof ApiClientError
        ? formErrorMessage(cause, t('child.rename.failed'))
        : t('child.rename.offline'))
    }
  }

  const editing: ConversationTitleEditor | null = value === null ? null : {
    ariaLabel: t('child.rename.headerTitle'),
    autoFocus: true,
    error,
    maxLength: CONVERSATION_TITLE_MAX_CHARS,
    onCancel: stop,
    onChange: (next) => {
      typed.current = next
      setValue(next)
      setError(null)
    },
    onCommit: () => void commit(),
    placeholder: current,
    value,
  }
  const start = () => {
    typed.current = current
    setValue(current)
  }
  /** Leaving the conversation ends a rename that was not finished. */
  return { cancel: stop, editing, start }
}
