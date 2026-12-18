import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router-dom'

import { useMoveConversationUpdates } from '../../../../facades/agents/conversations/conversation-sources'
import { useConversation } from '../../../../facades/threads/conversation'
import type { AgentRecord, ChannelRecord } from '../../../../lib/api-client'
import { claimError } from '../../../../lib/claimed-errors'
import { conversationPath } from '../../../../lib/conversation-path'
import { isReactNativeWebView } from '../../../../lib/native-shell'
import { useOverlayLayerCovered } from '../../../../navigation/overlay-layer'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import {
  conversationMoveAnswer, conversationMoveRouteState, conversationMoveNotice, createConversationMoveArrivals,
  createConversationMovePresses, mayMoveConversationUpdates, readConversationMoveKept, withoutConversationMoveKept,
  type ConversationMoveDoorway, type ConversationMoved, type ConversationMoveNotice, type ConversationMovePress,
} from '../move-conversation-updates'
import { currentDmConversation } from '../channel-tabs'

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
 * Presses and notices are kept per conversation (`createConversationMovePresses`):
 * the person may start a move in one conversation and another elsewhere, and
 * each answer, its notice and its Try again stay with the conversation it was
 * pressed in. The notice belongs to that conversation, not to the menu item:
 * the server announces a move before it answers, so the item can go while the
 * answer is lost, and Try again must stay.
 *
 * Dismissing "what stayed" replaces the current entry's state without it,
 * through the navigation framework, so a reload or Back does not bring it back.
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
  const record = query.isError ? null
    : currentDmConversation(activeChannel, activeThreadId, conversationAgent, query.data)
  const { mutateAsync } = useMoveConversationUpdates()
  const [notices, setNotices] = useState<Readonly<Record<string, ConversationMoveNotice>>>({})
  const [presses] = useState(createConversationMovePresses)
  const [arrivals] = useState(createConversationMoveArrivals)
  const origin = useRef(location.key)
  // What an on-screen success does: open the new conversation, with what stayed.
  const openMoved = useCallback((moved: ConversationMoved) => {
    const state = conversationMoveRouteState(moved, isReactNativeWebView() ? origin.current : undefined)
    void openRoute(conversationPath({ id: moved.result.threadId, channel: { id: moved.result.channelId } }),
      state ? { state } : undefined)
  }, [openRoute])
  // Where the reader stands when an answer arrives: one who has gone on to
  // another conversation or, on a phone, has a page pushed over this one (the
  // stack keeps it mounted beneath, its layer covered: `useOverlayLayerCovered`)
  // is not pulled into it; the success waits until this surface shows its
  // conversation again (`arrivals`). Where no stack hosts the screen, it is
  // never covered. A surface that unmounts, leaving Channels, keeps nothing.
  const covered = useOverlayLayerCovered()
  const onScreen = useRef<string | null>(activeThreadId)
  useLayoutEffect(() => {
    origin.current = location.key
    onScreen.current = covered ? null : activeThreadId
    const arrived = arrivals.take(onScreen.current)
    if (arrived) openMoved(arrived)
    return () => { onScreen.current = null }
  }, [activeThreadId, arrivals, covered, location.key, openMoved])
  const notice = readConversationMoveKept(location.state, activeThreadId)
  const kept = notice?.channelId === activeChannel?.id ? notice : null

  const setNoticeFor = useCallback((threadId: string, next: ConversationMoveNotice | null) => {
    setNotices((all) => {
      const rest: Record<string, ConversationMoveNotice> = { ...all }
      delete rest[threadId]
      return next ? { ...rest, [threadId]: next } : rest
    })
  }, [])

  const send = useCallback((current: ConversationMovePress) => {
    if (!conversationAgent || !activeChannel) return
    const channelId = activeChannel.id
    setNoticeFor(current.threadId, { kind: 'pending' })
    mutateAsync({ agentId: conversationAgent.id, ...current }).then((result) => {
      const answered = conversationMoveAnswer(presses, current, { kind: 'moved' }, onScreen.current)
      if (!answered) return
      setNoticeFor(current.threadId, answered.notice)
      const moved = { channelId, result, threadId: current.threadId }
      if (answered.open) openMoved(moved)
      else if (answered.keep) arrivals.hold(moved)
    }, (error: unknown) => {
      claimError(error)
      const answered = conversationMoveAnswer(presses, current,
        { kind: 'failed', notice: conversationMoveNotice(error, t) }, onScreen.current)
      if (answered) setNoticeFor(current.threadId, answered.notice)
    })
  }, [activeChannel, arrivals, conversationAgent, mutateAsync, openMoved, presses, setNoticeFor, t])

  const onMove = useCallback(() => {
    // A failed press here is still outstanding: pressing again is its retry.
    if (activeThreadId) send(presses.press(activeThreadId))
  }, [activeThreadId, presses, send])

  const onRetry = useCallback(() => {
    const outstanding = activeThreadId ? presses.outstanding(activeThreadId) : null
    if (outstanding) send(outstanding)
  }, [activeThreadId, presses, send])

  const onDismiss = useCallback(() => {
    if (!activeThreadId) return
    presses.drop(activeThreadId)
    setNoticeFor(activeThreadId, null)
  }, [activeThreadId, presses, setNoticeFor])

  const onDismissKept = useCallback(() => {
    void openRoute({ pathname: location.pathname, search: location.search, hash: location.hash },
      { replace: true, state: withoutConversationMoveKept(location.state) })
  }, [location.hash, location.pathname, location.search, location.state, openRoute])

  const offered = mayMoveConversationUpdates({
    channel: activeChannel, conversation: record, conversationAgentId: conversationAgent?.id ?? null,
  })
  // A notice belongs to the conversation it was pressed in; another one on screen shows its own.
  const shown = activeThreadId ? notices[activeThreadId] ?? null : null
  if (!offered && !shown && !kept) return null
  return { kept, notice: shown, offered, onDismiss, onDismissKept, onMove, onRetry }
}
