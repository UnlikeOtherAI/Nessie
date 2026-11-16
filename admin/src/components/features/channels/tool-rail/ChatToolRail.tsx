import { Icon } from '../../../primitives/icons'
import { useTranslation } from 'react-i18next'

import { attentionBadgeText } from '../../../../facades/alerts/section-attention'
import type { ChatTool, ChatToolId } from './chat-tools'

type ChatToolRailProps = {
  /**
   * Why a tool cannot open right now, or absent when it can. The rail says it
   * rather than swallowing the press: a button that looks live and does
   * nothing is worse than one that explains itself.
   */
  blockedReason: string | null
  /** Tools with something happening right now get a live dot. */
  liveTools: ReadonlySet<ChatToolId>
  openTool: ChatToolId | null
  /**
   * The tools this agent has (`availableChatTools`), in table order. The rail
   * draws exactly these: a button for a capability the agent does not have is
   * a door onto an empty room.
   */
  tools: readonly ChatTool[]
  /**
   * What is unread behind a tool: the room's conversations other than the one
   * on screen. The room's own badge counts them, so the tool that lists them
   * says how many.
   */
  unreadTools?: Partial<Record<ChatToolId, number>>
  onToggle: (tool: ChatToolId) => void
}

/** What a live dot on each tool means, read out to a screen reader. */
/**
 * The agent's tools, standing beside its conversation.
 *
 * It is a rail rather than a menu because it is persistent: the point is to
 * see, without opening anything, that this agent has a browser and whether it
 * is running. Selecting a tool opens its column next to the chat — the chat
 * narrows, nothing is covered — and selecting it again closes it.
 *
 * The idiom is the shell's own navigation rail (`.admin-rail-btn`), down to
 * the label under the glyph and no hover tooltip: the shell portals those
 * because its rail clips, and a right-edge rail has nowhere to portal to.
 */
export const ChatToolRail = ({
  blockedReason,
  liveTools,
  onToggle,
  openTool,
  tools,
  unreadTools = {},
}: ChatToolRailProps) => {
  const { t } = useTranslation('channels')
  const labels: Record<ChatToolId, string> = {
    browser: t('child.toolRail.browser'),
    conversations: t('child.toolRail.conversations'),
  }
  const liveLabels: Record<ChatToolId, string> = {
    browser: t('child.toolRail.browsingNow'),
    conversations: t('child.toolRail.conversationRunning'),
  }
  return (
  <aside
    aria-label={t('child.toolRail.agentTools')}
    className={[
      // 84px rather than the shell rail's 65: this rail clips its overflow, and
      // "Conversations" is 69px at the rail's 10px label size, so at 65 the
      // widest label was cut off mid-word — a control whose name is half a word
      // names no decision at all.
      'flex h-full w-[84px] flex-shrink-0 flex-col items-center overflow-x-hidden overflow-y-auto',
      'border-l border-[color:var(--sep)] bg-[color:var(--rail)] px-2 py-2',
    ].join(' ')}
  >
    {tools.map((tool) => {
      const live = liveTools.has(tool.id)
      const unread = unreadTools[tool.id] ?? 0
      return (
        <button
          // `aria-disabled` rather than `disabled`: a disabled button shows no
          // tooltip in Safari, and the reason is the whole point of leaving
          // the button on screen.
          aria-disabled={blockedReason !== null}
          aria-pressed={openTool === tool.id}
          className={`admin-rail-btn ${openTool === tool.id ? 'active' : ''} ${
            blockedReason === null ? '' : 'cursor-not-allowed opacity-50'}`}
          key={tool.id}
          onClick={() => { if (blockedReason === null) onToggle(tool.id) }}
          title={blockedReason ?? undefined}
          type="button"
        >
          <span className="admin-rail-btn-icon relative">
            <Icon name={tool.icon} size="lg" />
            {live ? (
              <span
                aria-hidden="true"
                className="absolute right-1 top-1 h-2 w-2 rounded-full bg-[color:var(--success)]"
              />
            ) : null}
            {unread > 0 ? (
              <span className="nav-attention-badge sidebar-unread-count" data-nav-part="unread">
                {attentionBadgeText(unread)}
              </span>
            ) : null}
          </span>
          <span className="admin-rail-btn-label">{labels[tool.id]}</span>
          {live ? <span className="sr-only">{liveLabels[tool.id]}</span> : null}
          {blockedReason === null ? null : <span className="sr-only">{blockedReason}</span>}
        </button>
      )
    })}
  </aside>
  )
}
