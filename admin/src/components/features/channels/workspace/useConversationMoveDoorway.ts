import { useCallback, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { useMoveConversationUpdates } from '../../../../facades/agents/conversations/conversation-sources'
import { useConversation } from '../../../../facades/threads/conversation'
import type { AgentRecord, ChannelRecord } from '../../../../lib/api-client'
import { conversationPath } from '../../../../lib/conversation-path'
import {
  conversationMoveNotice, mayMoveConversationUpdates, type ConversationMoveDoorway, type ConversationMoveNotice,
} from '../move-conversation-updates'

/**
 * "Move updates to a new conversation" for the conversation on screen: whether
 * it is offered, what a press does, and what the header says meanwhile.
 *
 * One `clientRequestId` per press of the menu item, kept only for Try again on
 * that press: the server answers a repeat of the same request with the first
 * result (`repeated: true`), so a retry after a lost answer opens the same new
 * conversation rather than a second one. A fresh press is a new request.
 */
export const useConversationMoveDoorway = (input: {
  activeChannel: ChannelRecord | null
  activeThreadId: string | null
  conversationAgent: AgentRecord | null
  onOpenRoute: (path: string) => void
}): ConversationMoveDoorway | null => {
  const { activeChannel, activeThreadId, conversationAgent, onOpenRoute } = input
  const { t } = useTranslation('channels')
  // A DM's General thread is the room, and has nothing to move; only its
  // other conversations are read, and that read is the header's own, cached.
  const candidate = activeChannel?.type === 'dm' && !activeChannel.isGroupDm && activeThreadId !== null
    && activeThreadId !== activeChannel.defaultThreadId
  const record = useConversation(candidate ? activeThreadId : undefined).data ?? null
  const { mutateAsync } = useMoveConversationUpdates()
  // What the header says, by the conversation the press was made in.
  const [notice, setNotice] = useState<{ notice: ConversationMoveNotice; threadId: string } | null>(null)
  // The press a retry repeats; cleared once the move is done or refused.
  const press = useRef<{ clientRequestId: string; threadId: string } | null>(null)

  const send = useCallback((current: { clientRequestId: string; threadId: string }) => {
    if (!conversationAgent) return
    setNotice({ notice: { kind: 'pending' }, threadId: current.threadId })
    mutateAsync({ agentId: conversationAgent.id, ...current }).then((result) => {
      press.current = null
      setNotice(null)
      onOpenRoute(conversationPath({ id: result.threadId, channel: { id: result.channelId } }))
    }, (error: unknown) => {
      const failure = conversationMoveNotice(error, t)
      // Only a failure a retry may cure keeps the press; a refusal ends it.
      if (failure.kind === 'refused') press.current = null
      setNotice({ notice: failure, threadId: current.threadId })
    })
  }, [conversationAgent, mutateAsync, onOpenRoute, t])

  const onMove = useCallback(() => {
    if (!activeThreadId) return
    press.current = { clientRequestId: crypto.randomUUID(), threadId: activeThreadId }
    send(press.current)
  }, [activeThreadId, send])

  const onRetry = useCallback(() => {
    if (press.current?.threadId === activeThreadId) send(press.current)
  }, [activeThreadId, send])

  const onDismiss = useCallback(() => {
    press.current = null
    setNotice(null)
  }, [])

  if (!mayMoveConversationUpdates({
    channel: activeChannel, conversation: record, conversationAgentId: conversationAgent?.id ?? null,
  })) return null
  // A notice belongs to the conversation it was pressed in; another one on screen starts clean.
  return { notice: notice?.threadId === activeThreadId ? notice.notice : null, onDismiss, onMove, onRetry }
}
