import { useLayoutEffect, useState } from 'react'
import { useLocation } from 'react-router-dom'
import type { WorkFoldKind } from '../../../../facades/agents/conversations/useAgentConversationRows'
import { useOverlayLayerCovered } from '../../../../navigation/overlay-layer'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { createVisitMemory } from '../../../../navigation/visit-memory'
import { usePageContentVisible } from '../../../shared/PageArrival'

type OpenGroups = Partial<Record<WorkFoldKind, boolean>>
const visits = createVisitMemory<{ agentId: string; threadId: string; open: OpenGroups }>()

/** Preserve Activity's list when a review opens the very chat that led to the agent.
 *  The same rows in the conversation selector still switch chats in place. */
export const useConversationListVisit = (agentId: string | undefined, activity: boolean) => {
  const { key } = useLocation()
  const covered = useOverlayLayerCovered(activity)
  const visible = usePageContentVisible()
  const navigate = useOpenRoute()
  const [foldOpen, setFoldOpen] = useState<OpenGroups>({})
  const [focusId, setFocusId] = useState<string>()

  useLayoutEffect(() => {
    if (!activity) return
    const visit = !covered && visits.get(key)
    const selection = visit && visit.agentId === agentId ? visit : undefined
    if (selection) setFoldOpen(selection.open)
    setFocusId(selection?.threadId)
  }, [activity, agentId, covered, key])

  const openConversation = (threadId: string, to: string) => {
    if (activity && agentId) {
      visits.remember(key, { agentId, threadId, open: foldOpen })
      void navigate(to, { state: { interfaceChatOriginKey: key } })
    } else {
      void navigate(to)
    }
  }
  return { foldOpen, setFoldOpen, focusId: visible ? focusId : undefined, openConversation }
}
