import { userDisplayLabel } from '../../../lib/user-display-label'
import { conversationPaneRoutes, useConversationRouteBase } from './conversation-route-base'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigationType, useParams } from 'react-router-dom'
import {
  useThreadMessage,
  useThreadReplies,
} from '../../../facades/threads/hooks'
import { THREAD_PANEL_CLOSE_MS, THREAD_PANEL_WIDTH_STORAGE_KEY } from './thread-panel/thread-panel-layout'
import { type ThreadParticipant } from './thread-panel/thread-replies'
import { useSidePanelGeometry } from '../../../hooks/useSidePanelGeometry'
import type { AgentRecord, ChannelRecord, UserRecord } from '../../../lib/api-client'
import { usePhoneLayout } from '../../../navigation/mobile-shell'
import { usePhoneNavigation } from '../../../navigation/PhoneNavigationContext'
import { useReducedMotion } from '../../../navigation/reduced-motion'
import { useAgentIdentityLookup } from '../../../providers/AgentIdentityProvider'
import { focusComposerState } from '../../../facades/agents/conversations/conversation-intent'

/**
 * What an opening carries besides its root: the caret in the reply composer on
 * arrival (the bubble's reply control), or one message to scroll to and flash
 * (`?messageId=`, the panel's own message jump — the alert links' intent).
 */
export type OpenThreadOptions = { focusComposer?: boolean; messageId?: string; replace?: boolean }

interface UseReplyThreadParams {
  activeChannel: ChannelRecord | null
  agents: AgentRecord[]
  channelUsers: UserRecord[]
  scopedThreadId?: string
}

// Owns the reply-thread panel state (#233): the open root message lives in the
// URL (/channels/:channelId/threads/:threadId/replies/:rootMessageId) so the
// panel is deep-linkable and browser Back closes it, plus the drag-resizable
// panel width persisted to localStorage.
export const useReplyThread = ({
  activeChannel,
  agents,
  channelUsers,
  scopedThreadId,
}: UseReplyThreadParams) => {
  const navigate = useOpenRoute()
  const location = useLocation()
  const navigationType = useNavigationType()
  const phoneLayout = usePhoneLayout()
  const phoneNavigation = usePhoneNavigation()
  const reducedMotion = useReducedMotion()
  const params = useParams()
  const channelId = params.channelId ?? activeChannel?.id
  const { threadId, rootMessageId } = params
  // The route carries the container thread; on plain channel routes the
  // channel's default thread is the container.
  const activeThreadId = scopedThreadId ?? threadId ?? activeChannel?.defaultThreadId
  const openRootMessageId = rootMessageId ?? null
  const routeBase = useConversationRouteBase()
  const { conversation: conversationPath, owner, thread: replyPath } = conversationPaneRoutes(
    routeBase, channelId, activeChannel, activeThreadId,
  )

  // The panel leaves before the route does. `isClosing` is what the panel
  // animates on, and the navigation is held until that finishes so the panel
  // still has a thread to render while it goes — its queries are keyed on the
  // open root, so navigating first would blank it mid-animation.
  const [isClosing, setIsClosing] = useState(false)
  const closeTimer = useRef<number | null>(null)

  const cancelPendingClose = useCallback(() => {
    if (closeTimer.current !== null) {
      window.clearTimeout(closeTimer.current)
      closeTimer.current = null
    }
    setIsClosing(false)
  }, [])

  useEffect(() => () => {
    if (closeTimer.current !== null) {
      window.clearTimeout(closeTimer.current)
    }
  }, [])

  // A different conversation or root retires any pending close of the old panel.
  useLayoutEffect(cancelPendingClose, [activeThreadId, openRootMessageId, cancelPendingClose])
  // A new alert can reopen the same root. Cancel before a closing timer can
  // run; a replacing intent-strip is not a new arrival and must not undo Back.
  useLayoutEffect(() => {
    if (navigationType !== 'REPLACE') cancelPendingClose()
  }, [location.key, navigationType, cancelPendingClose])

  // The route reached the channel, so whatever started the close is finished.
  // Resetting here rather than beside the navigate keeps the panel from
  // flashing back to full width for the frame before it unmounts.
  useEffect(() => {
    if (openRootMessageId === null) {
      setIsClosing(false)
    }
  }, [openRootMessageId])

  const openThread = useCallback(
    (rootId: string, options: OpenThreadOptions = {}) => {
      if (!channelId || !activeThreadId) {
        return
      }
      // A reply control lives inside the conversation column, so clicking one
      // passes through the tap-outside handler on the way here. Opening always
      // wins over a close that same click just started.
      cancelPendingClose()
      const jump = options.messageId ? `?messageId=${encodeURIComponent(options.messageId)}` : ''
      navigate(`${replyPath}/replies/${rootId}${jump}`, {
        ...(options.focusComposer ? { state: focusComposerState() } : {}),
        ...(options.replace ? { replace: true } : {}),
      })
    },
    [activeThreadId, cancelPendingClose, channelId, navigate, replyPath],
  )

  const closeThread = useCallback(() => {
    if (activeChannel?.dashboardId && phoneNavigation) {
      phoneNavigation.performRouteBack()
      return
    }
    if (phoneLayout && phoneNavigation) {
      // Keep real origins and overlay owners. The generic channel parent
      // cannot distinguish General from another conversation in the room.
      const action = phoneNavigation.resolveBackAction()
      if (action?.kind === 'route' && action.mode === 'replace' && conversationPath !== owner
        && action.to.split('?')[0] === owner) {
        phoneNavigation.back({ returnTo: conversationPath, fallback: owner })
      } else phoneNavigation.performBack()
      return
    }
    if (!channelId || closeTimer.current !== null) {
      return
    }
    // Somebody who has asked for less motion gets no dead pause either.
    if (reducedMotion) {
      navigate(conversationPath)
      return
    }
    setIsClosing(true)
    closeTimer.current = window.setTimeout(() => {
      closeTimer.current = null
      navigate(conversationPath)
    }, THREAD_PANEL_CLOSE_MS)
  }, [
    activeChannel?.dashboardId, channelId, conversationPath, navigate, owner, phoneLayout,
    phoneNavigation, reducedMotion,
  ])

  // Tapping back into the conversation column dismisses the thread, the way
  // the tablet scrim already does — at desktop widths the column is the only
  // "outside" there is. A click that ended a text selection is the person
  // reading, not leaving.
  const closeThreadFromConversation = useCallback(() => {
    if (!openRootMessageId) {
      return
    }
    const selection = window.getSelection()
    if (selection && !selection.isCollapsed) {
      return
    }
    closeThread()
  }, [closeThread, openRootMessageId])

  const {
    panelWidth,
    persistPanelWidth,
    resizePanel,
    resizePanelWithKeyboard,
    viewportWidth,
  } = useSidePanelGeometry(THREAD_PANEL_WIDTH_STORAGE_KEY, {
    // This hook runs for every conversation, thread or no thread, so the
    // geometry outlives the panel. The tool column to the right resizes the
    // boundary it shares with this panel, and it finds this panel by its
    // storage key — so a closed thread must not answer, or dragging the
    // browser column's handle would push a width nobody can see.
    isPresent: openRootMessageId !== null,
  })

  const rootQuery = useThreadMessage(activeThreadId, openRootMessageId ?? undefined)
  const repliesQuery = useThreadReplies(activeThreadId, openRootMessageId ?? undefined)

  const lookupAgentIdentity = useAgentIdentityLookup()
  const agentMap = useMemo(
    () => new Map<string, AgentRecord>(agents.map((agent) => [agent.id, agent])),
    [agents],
  )
  const userMap = useMemo(
    () => new Map(channelUsers.map((user) => [user.id, user])),
    [channelUsers],
  )
  // Summary-bar participants are user or agent ids; resolve both so the
  // overlapping avatars can mix people and agents.
  const resolveThreadParticipant = useCallback(
    (participantId: string): ThreadParticipant | null => {
      const user = userMap.get(participantId)
      if (user) {
        return {
          kind: 'user',
          userId: user.id,
          avatarAttachmentId: user.avatarAttachmentId,
          avatarUrl: user.avatarUrl,
          displayName: userDisplayLabel(user.displayName),
        }
      }
      // The directory answers for the system-managed tier the entitled agent
      // list omits; without it a global agent that replied in a thread was
      // dropped from the summary bar's avatar stack entirely.
      const agent = agentMap.get(participantId) ?? lookupAgentIdentity(participantId)
      return agent ? { kind: 'agent', agent } : null
    },
    [agentMap, lookupAgentIdentity, userMap],
  )

  return {
    activeThreadId,
    closeThread,
    closeThreadFromConversation,
    isClosing,
    openRootMessageId,
    openThread,
    panelWidth,
    persistPanelWidth,
    repliesQuery,
    resizePanel,
    resizePanelWithKeyboard,
    resolveThreadParticipant,
    rootQuery,
    viewportWidth,
  }
}
