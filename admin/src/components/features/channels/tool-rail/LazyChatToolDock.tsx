import { Suspense, useEffect } from 'react'
import { useTranslation } from 'react-i18next'

import { lazyDoorway, preloadWhenIdle } from '../../../../hooks/lazy-doorway'
import { useViewport } from '../../../../hooks/useViewport'
import { useNavigationLayout } from '../../../../navigation/mobile-shell'
import { AgentScreenPanelPlaceholder, preloadAgentScreenPanel } from '../../browser-cloud/LazyAgentScreenPanel'
import type { ChatToolDockProps } from './ChatToolDock'
import { ChatToolRail } from './ChatToolRail'
import { availableChatTools, chatToolColumnCrowded, chatToolDoorway, type ChatToolId } from './chat-tools'

const ChatToolDock = lazyDoorway(() => import('./ChatToolDock').then((module) => module.ChatToolDock))

const NOTHING_LIVE: ReadonlySet<ChatToolId> = new Set()

/**
 * The tool dock, loaded when it first has something to draw
 * (docs/standards/admin/first-load.md).
 *
 * Beside a conversation that is the rail, so the dock is fetched as soon as a
 * room with tools is on screen. The rail itself is small and is here already:
 * it stands in for the dock until the dock lands, with every button working,
 * so nothing appears late and the conversation never changes width. Only the
 * live dots wait, which are the dock's own reads. A Browser column the reader
 * left open is held at its width the same way, and its code is fetched
 * alongside the dock's rather than after it.
 *
 * On a single column there is no rail — the header carries the tools — and the
 * dock draws nothing until one of them is open, so its code waits for the
 * browser to be idle instead of arriving with the conversation.
 */
export const LazyChatToolDock = (props: ChatToolDockProps) => {
  const {
    agents, embedded = false, hideConversations, onClose, onToggle, openTool, otherPanelOpen, routed, selfBrowser,
  } = props
  const { t } = useTranslation('channels')
  const layout = useNavigationLayout()
  const { atLeast } = useViewport()
  const single = embedded || layout === 'single'
  const resting = single && openTool === null
  // The dock's own rules, from the same functions it reads them from.
  const tools = availableChatTools(agents, hideConversations, selfBrowser)
  const browserOffered = tools.some((tool) => tool.id === 'browser')
  const crowded = chatToolColumnCrowded({ otherPanelOpen, roomForBoth: atLeast['2xl'], routed })
  const browserColumnComing = browserOffered && openTool === 'browser' && !crowded
  const railComing = tools.length > 0 && chatToolDoorway({ hasToolAgents: true, single }) === 'rail'

  useEffect(() => {
    if (resting) preloadWhenIdle(ChatToolDock)
  }, [resting])
  useEffect(() => {
    if (browserColumnComing) preloadAgentScreenPanel()
  }, [browserColumnComing])

  if (resting) return null

  return (
    <Suspense
      fallback={(
        <>
          {browserColumnComing ? <AgentScreenPanelPlaceholder embedded={embedded} onClose={onClose} /> : null}
          {railComing ? (
            <ChatToolRail
              blockedReason={crowded ? t('child.toolRail.crowdedReason') : null}
              liveTools={NOTHING_LIVE}
              onToggle={onToggle}
              openTool={crowded ? null : openTool}
              tools={tools}
            />
          ) : null}
        </>
      )}
    >
      <ChatToolDock {...props} />
    </Suspense>
  )
}
