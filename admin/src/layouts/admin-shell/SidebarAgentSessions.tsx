import { useEffect, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { formErrorMessage } from '../../facades/forms/form-errors'
import { useAgentConversations, useStartAgentConversation } from '../../facades/agents/hooks'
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
 *
 * Until the DM holds a conversation the tree is "New conversation" alone, and
 * that row leads to the DM's home rather than opening an empty thread: the
 * home is where a first conversation starts, with its suggestions to start
 * from. Standing on the home already, the press goes nowhere.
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
  const home = `/channels/${encodeURIComponent(channelId)}`
  // The very page the list below reads — same room, same five — so asking
  // costs no request of its own. Only a settled, empty answer counts: while it
  // is unknown, or if it failed, the row starts a conversation as it always has.
  const listed = useAgentConversations(agentId, {
    enabled: expanded,
    room: { channelId, pageSize: SIDEBAR_CONVERSATION_LIMIT },
  })
  const nothingYet = listed.isSuccess && listed.data.length === 0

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
    if (nothingYet) {
      if (pathname !== home) void navigate(home)
      return
    }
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
            preview={{ limit: SIDEBAR_CONVERSATION_LIMIT, moreHref: home }}
            roomId={channelId}
          />
        </div>
      ) : null}
    </div>
  )
}
