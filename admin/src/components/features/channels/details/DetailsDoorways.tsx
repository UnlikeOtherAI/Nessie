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
      {detail ? <span className="mt-0.5 block text-xs text-[color:var(--tx3)]">{detail}</span> : null}
    </span>
    <svg aria-hidden="true" className="h-5 w-5 flex-shrink-0 text-[color:var(--tx3)]" fill="none" stroke="currentColor" strokeWidth="1.8" viewBox="0 0 24 24">
      <path d="m9 18 6-6-6-6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  </button>
)

type DetailsDoorwaysProps = {
  onOpenFiles: () => void
  onOpenMembers: () => void
  memberSummary: string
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
 * and Browser, and its Files. The tool rows read the same table as
 * the rail (`CHAT_TOOLS`) and open the same route the conversation header's
 * own tool action opens — a second doorway, never a second implementation.
 */
export const DetailsDoorways = ({
  onOpenFiles, onOpenMembers, onOpenTool, threadId, tools, memberSummary,
}: DetailsDoorwaysProps) => {
  const { t } = useTranslation('channels')
  const sessions = useThreadBrowserSessions(tools.length > 0 ? threadId : null, {
    refetchInterval: RAIL_POLL_MS,
  })
  const browsing = (sessions.data?.sessions.length ?? 0) > 0
  const actions = [
    { id: 'files', role: 'link' as const, label: t('tabs.files'), detail: t('files.caption'), activate: onOpenFiles },
    { id: 'members', role: 'link' as const, label: t('child.info.members'), detail: memberSummary, activate: onOpenMembers },
    ...tools.map(tool => ({
      id: tool.id, role: 'link' as const, label: t(tool.label),
      detail: tool.id === 'browser' && browsing ? t('child.info.browsingDetail') : t(tool.description),
      activate: () => onOpenTool(tool.id),
    })),
  ]
  const label = t('overhaul.inConversation')
  return <ChannelPanelHost id="conversation-tools" label={label} actions={actions}>
    <nav aria-label={label} className="grid min-w-0 grid-cols-1">
      {actions.map(item => <Disclosure key={item.id} label={item.label} detail={item.detail}
        onClick={item.activate} />)}
    </nav>
  </ChannelPanelHost>
}
