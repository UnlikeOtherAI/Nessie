import { useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'

import { BrowserPip } from '../../browser-cloud/pip/BrowserPip'
import { useBrowserFloat } from '../../browser-cloud/pip/BrowserFloatProvider'

type ChatBrowserPipProps = {
  /** The agent whose browser this is; null in the person's conversation with themselves. */
  agentName: string | null
  /** The live session, or null when the browser has closed. */
  liveSessionId: string | null
  onOpen: () => void
  onTakeControl: (sessionId: string) => void
  /** The Browser column (or its full screen) is showing this browser already. */
  panelOpen: boolean
  /** Where in the conversation the miniature stands; null until the surface has drawn it. */
  slot: HTMLElement | null
}

/**
 * The conversation's miniature of the agent's browser, placed in the corner
 * its surface sets aside (`ChannelConversationSurface`'s preview slot).
 *
 * It stands while a browser is live and is not already in view: opening the
 * Browser column, or popping the browser out into a window of its own, plays
 * it out, and closing them brings it back. A browser that closes plays it out
 * too, rather than snapping it away.
 */
export const ChatBrowserPip = ({
  agentName, liveSessionId, onOpen, onTakeControl, panelOpen, slot,
}: ChatBrowserPipProps) => {
  const { t } = useTranslation('browserCloud')
  const float = useBrowserFloat()
  const [shownSessionId, setShownSessionId] = useState(liveSessionId)
  if (liveSessionId !== null && liveSessionId !== shownSessionId) setShownSessionId(liveSessionId)
  const liveRef = useRef(liveSessionId)
  liveRef.current = liveSessionId
  if (!slot || shownSessionId === null) return null
  const sessionId = shownSessionId
  const present = liveSessionId === sessionId && !panelOpen && !float.floating.has(sessionId)
  const title = t('pip.region', { agent: agentName ?? t('direct.you') })
  return createPortal(
    <BrowserPip
      agentName={agentName}
      key={sessionId}
      onGone={() => setShownSessionId((current) =>
        current === sessionId && liveRef.current !== sessionId ? null : current)}
      onOpen={onOpen}
      onPopOut={float.available ? () => {
        void float.open(sessionId, title).then((opened) => {
          if (!opened) onOpen()
        })
      } : undefined}
      onTakeControl={() => onTakeControl(sessionId)}
      present={present}
      sessionId={sessionId}
    />,
    slot,
  )
}
