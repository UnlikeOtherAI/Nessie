import { useCallback, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router-dom'

import { useMoveConversationUpdates } from '../../../../facades/agents/conversations/conversation-sources'
import { useConversation } from '../../../../facades/threads/conversation'
import type { AgentRecord, ChannelRecord } from '../../../../lib/api-client'
import { conversationPath } from '../../../../lib/conversation-path'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import {
  conversationMoveKeptState, conversationMoveNotice, mayMoveConversationUpdates, readConversationMoveKept,
  type ConversationMoveDoorway, type ConversationMoveNotice,
} from '../move-conversation-updates'

type Press = { clientRequestId: string; threadId: string }

/**
 * "Move updates to a new conversation" for the conversation on screen: whether
 * it is offered, what a press does, what the header says meanwhile, and what
 * stayed behind once it is done. One instance per conversation surface, shared
 * by the header's menu and the Triggers tab's action, so both are one press.
 *
 * One `clientRequestId` per press, kept while that press has failed: Try
 * again, and the menu item pressed again in the same conversation, repeat it,
 * and the server answers a repeat with the first result (`repeated: true`), so
 * a retry after a lost answer opens the same new conversation rather than a
 * second one. A refusal or a success ends the press; the next one is new.
 *
 * The notice belongs to the conversation the press was made in, not to the
 * menu item: the server announces a move before it answers, so the item can go
 * while the answer is lost, and Try again must stay.
 */
export const useConversationMoveDoorway = (input: {
  activeChannel: ChannelRecord | null
  activeThreadId: string | null
  conversationAgent: AgentRecord | null
}): ConversationMoveDoorway | null => {
  const { activeChannel, activeThreadId, conversationAgent } = input
  const { t } = useTranslation('channels')
  const openRoute = useOpenRoute()
  const location = useLocation()
  // A DM's General thread is the room, and has nothing to move; only its
  // other conversations are read, and that read is the header's own, cached.
  const candidate = activeChannel?.type === 'dm' && !activeChannel.isGroupDm && activeThreadId !== null
    && activeThreadId !== activeChannel.defaultThreadId
  const query = useConversation(candidate ? activeThreadId : undefined)
  // `keepPreviousData` holds the last conversation's record across a switch; only this one's counts.
  const record = query.data?.id === activeThreadId ? query.data : null
  const { mutateAsync } = useMoveConversationUpdates()
  const [notice, setNotice] = useState<{ notice: ConversationMoveNotice; threadId: string } | null>(null)
  // The press a retry repeats, while it has not succeeded or been refused.
  const press = useRef<Press | null>(null)
  // Where the reader stands when an answer arrives: one who has gone on to
  // another conversation is not pulled out of it.
  const onScreen = useRef(activeThreadId)
  onScreen.current = activeThreadId
  // The "what stayed" notice this arrival carries, until it is dismissed.
  const [dismissedKept, setDismissedKept] = useState<string | null>(null)
  const kept = dismissedKept === location.key ? null : readConversationMoveKept(location.state, activeThreadId)

  const send = useCallback((current: Press) => {
    if (!conversationAgent || !activeChannel) return
    const channelId = activeChannel.id
    setNotice({ notice: { kind: 'pending' }, threadId: current.threadId })
    mutateAsync({ agentId: conversationAgent.id, ...current }).then((result) => {
      if (press.current?.clientRequestId === current.clientRequestId) press.current = null
      setNotice((shown) => (shown?.threadId === current.threadId ? null : shown))
      if (onScreen.current !== current.threadId) return
      const state = conversationMoveKeptState(result, { channelId, threadId: current.threadId })
      void openRoute(conversationPath({ id: result.threadId, channel: { id: result.channelId } }),
        state ? { state } : undefined)
    }, (error: unknown) => {
      const failure = conversationMoveNotice(error, t)
      // Only a failure a retry may cure keeps the press; a refusal ends it.
      if (failure.kind === 'refused' && press.current?.clientRequestId === current.clientRequestId) {
        press.current = null
      }
      setNotice({ notice: failure, threadId: current.threadId })
    })
  }, [activeChannel, conversationAgent, mutateAsync, openRoute, t])

  const onMove = useCallback(() => {
    if (!activeThreadId) return
    // A failed press here is still outstanding: pressing again is its retry.
    if (press.current?.threadId !== activeThreadId) {
      press.current = { clientRequestId: crypto.randomUUID(), threadId: activeThreadId }
    }
    send(press.current)
  }, [activeThreadId, send])

  const onRetry = useCallback(() => {
    if (press.current?.threadId === activeThreadId) send(press.current)
  }, [activeThreadId, send])

  const onDismiss = useCallback(() => {
    press.current = null
    setNotice(null)
  }, [])

  const onDismissKept = useCallback(() => setDismissedKept(location.key), [location.key])

  const offered = mayMoveConversationUpdates({
    channel: activeChannel, conversation: record, conversationAgentId: conversationAgent?.id ?? null,
  })
  // A notice belongs to the conversation it was pressed in; another one on screen starts clean.
  const shown = notice?.threadId === activeThreadId ? notice.notice : null
  if (!offered && !shown && !kept) return null
  return { kept, notice: shown, offered, onDismiss, onDismissKept, onMove, onRetry }
}
