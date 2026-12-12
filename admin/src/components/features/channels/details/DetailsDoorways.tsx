import { ChannelPanelHost } from '../../../primitives/ChannelPanelHost'
import { useTranslation } from 'react-i18next'
import { RAIL_POLL_MS, useThreadBrowserSessions } from '../../../../facades/browser-cloud/hooks'
import type { ChatTool, ChatToolId } from '../tool-rail/chat-tools'

const Disclosure = ({
  detail,
  label,
  onClick,
}: {
  detail?: string
  label: string
  onClick: () => void
}) => (
  <button
    className="flex w-full items-center gap-3 border-b border-[color:var(--sep)] px-1 py-3 text-left transition-colors last:border-b-0 hover:bg-[color:var(--overlay-weak)]"
    onClick={onClick}
    type="button"
  >
    <span className="min-w-0 flex-1">
      <span className="block text-sm font-semibold text-[color:var(--tx)]">{label}</span>
      {detail ? <span className="mt-0.5 block truncate text-xs text-[color:var(--tx3)]">{detail}</span> : null}
    </span>
    <svg aria-hidden="true" className="h-5 w-5 flex-shrink-0 text-[color:var(--tx3)]" fill="none" stroke="currentColor" strokeWidth="1.8" viewBox="0 0 24 24">
      <path d="m9 18 6-6-6-6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  </button>
)

type DetailsDoorwaysProps = {
  onOpenFiles: () => void
  onOpenTool: (tool: ChatToolId) => void
  threadId: string | null
  /**
   * The tools this conversation's agents actually have (`availableChatTools`),
   * or empty where no agent works here.
   */
  tools: readonly ChatTool[]
}

/**
 * What else this conversation holds, as doorways: its agent's Conversations
 * and Browser, and its Files and links. The tool rows read the same table as
 * the rail (`CHAT_TOOLS`) and open the same route the conversation header's
 * own tool action opens — a second doorway, never a second implementation.
 */
export const DetailsDoorways = ({ onOpenFiles, onOpenTool, threadId, tools }: DetailsDoorwaysProps) => {
  const { t } = useTranslation('channels')
  const sessions = useThreadBrowserSessions(tools.length > 0 ? threadId : null, {
    refetchInterval: RAIL_POLL_MS,
  })
  const browsing = (sessions.data?.sessions.length ?? 0) > 0
  const actions = [
    ...tools.map(tool => ({
      id: tool.id, role: 'link' as const, label: t(tool.label),
      detail: tool.id === 'browser' && browsing ? t('child.info.browsingDetail') : t(tool.description),
      activate: () => onOpenTool(tool.id),
    })),
    { id: 'files', role: 'link' as const, label: t('overhaul.filesLinks'), detail: t('overhaul.filesLinksDetail'), activate: onOpenFiles },
  ]
  const label = t('overhaul.inConversation')
  return <ChannelPanelHost id="conversation-tools" label={label} actions={actions}>
    <nav aria-label={label} className="grid min-w-0 grid-cols-1">
      {actions.map(item => <Disclosure key={item.id} label={item.label} detail={item.detail}
        onClick={item.activate} />)}
    </nav>
  </ChannelPanelHost>
}
