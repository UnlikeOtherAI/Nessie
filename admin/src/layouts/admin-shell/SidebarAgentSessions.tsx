import { useEffect, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { formErrorMessage } from '../../facades/forms/form-errors'
import { useStartAgentConversation } from '../../facades/agents/hooks'
import { parseThreadIdFromPath } from '../../lib/channel-route'
import { getStoredJson, setStoredJson } from '../../lib/storage'
import { focusComposerState } from '../../components/features/agents/conversations/conversation-intent'
import {
  AgentConversationList,
  conversationPath,
} from '../../components/features/agents/conversations/AgentConversationList'
import { SidebarTreeChevron } from '../../components/primitives/SidebarTree'

/** How many of a DM's conversations the tree shows; the rest are on its home. */
export const SIDEBAR_CONVERSATION_LIMIT = 5

/**
 * Which agents' conversation lists the reader left open, by agent id. A
 * per-device convenience like the section collapse cookies, so a reload draws
 * the tree the reader left rather than folding it shut and reopening it.
 */
const EXPANDED_KEY = 'nessie.sidebar.agent-conversations-expanded'

const readExpanded = (): Record<string, boolean> => {
  const stored = getStoredJson(EXPANDED_KEY)
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return {}
  return Object.fromEntries(Object.entries(stored).filter(([, open]) => typeof open === 'boolean'))
}

const rememberExpanded = (agentId: string, open: boolean): void => {
  setStoredJson(EXPANDED_KEY, { ...readExpanded(), [agentId]: open })
}

type SidebarAgentSessionsProps = {
  agentId: string
  agentName: string
  channelId: string
  currentChannelId?: string
  entry: ReactNode
  pathname: string
}

/**
 * An agent DM's newest conversations, drawn as channel-tree children: the same
 * list as the DM's home, narrowed to the DM itself and cut at five, with the
 * rest one "Show more" away on that home.
 */
export const SidebarAgentSessions = ({
  agentId,
  agentName,
  channelId,
  currentChannelId,
  entry,
  pathname,
}: SidebarAgentSessionsProps) => {
  const { t } = useTranslation('agentConversations')
  const navigate = useNavigate()
  const start = useStartAgentConversation()
  const selected = currentChannelId === channelId
  const [expanded, setExpanded] = useState(() => readExpanded()[agentId] ?? selected)
  const [error, setError] = useState<string | null>(null)
  const childrenId = `sidebar-agent-sessions-${agentId}`

  useEffect(() => {
    if (selected) setExpanded(true)
  }, [pathname, selected])

  const toggle = () => {
    const next = !expanded
    rememberExpanded(agentId, next)
    setExpanded(next)
  }

  const startConversation = async () => {
    if (start.isPending) return
    setError(null)
    try {
      const result = await start.mutateAsync({ agentId, channelId })
      void navigate(conversationPath(result.conversation), { state: focusComposerState() })
    } catch (cause) {
      setError(formErrorMessage(cause, t('sidebar.startFailed')))
    }
  }

  return (
    <div className="sidebar-agent-group">
      <div className="relative">
        {entry}
        <button
          aria-controls={childrenId}
          aria-expanded={expanded}
          aria-label={expanded
            ? t('sidebar.collapse', { name: agentName })
            : t('sidebar.expand', { name: agentName })}
          className="sidebar-agent-disclosure"
          onClick={toggle}
          type="button"
        >
          <SidebarTreeChevron expanded={expanded} />
        </button>
      </div>
      {expanded ? (
        <div className="sidebar-agent-children" id={childrenId}>
          <button
            aria-label={t('sidebar.newWith', { name: agentName })}
            className="admin-sb-item sidebar-child sidebar-agent-new group"
            disabled={start.isPending}
            onClick={() => void startConversation()}
            type="button"
          >
            <span aria-hidden="true">＋</span>
            <span>{start.isPending ? t('starting') : t('newConversation')}</span>
          </button>
          {error ? <p className="px-2 py-1 text-xs text-[color:var(--danger-text)]" role="alert">{error}</p> : null}
          <AgentConversationList
            activeChannelId={channelId}
            activeThreadId={selected ? parseThreadIdFromPath(pathname) : null}
            agentId={agentId}
            presentation="sidebar"
            preview={{ limit: SIDEBAR_CONVERSATION_LIMIT, moreHref: `/channels/${encodeURIComponent(channelId)}` }}
            roomId={channelId}
          />
        </div>
      ) : null}
    </div>
  )
}
