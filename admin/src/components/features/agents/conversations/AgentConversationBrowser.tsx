import { useState } from 'react'
import { faMagnifyingGlass } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { useTranslation } from 'react-i18next'
import { CONVERSATION_SEARCH_MAX_CHARS } from '@nessie/schemas'

import { useDebouncedValue } from '../../../../hooks/useDebouncedValue'
import type { AgentRecord } from '../../../../lib/api-client'
import { agentDisplayName } from '../../../../facades/agents/agent-display-name'
import { AgentConversationList, openListCadence } from './AgentConversationList'
import { AgentConversationStartButton, useAgentConversationStart } from './AgentConversationStart'

/**
 * How many conversations each "Show more" adds — a screenful and then some,
 * so paging back through a long history is a handful of presses, not dozens.
 */
export const AGENT_CONVERSATION_BROWSER_PAGE_SIZE = 30

/**
 * The column's width. `useConversationsColumnFit` reads the same number to
 * decide whether it fits, so the two can never disagree about how wide it is.
 */
export const AGENT_CONVERSATIONS_COLUMN_WIDTH = 256

/** How long typing rests before the list asks the server again. */
const SEARCH_DEBOUNCE_MS = 250

type AgentConversationBrowserProps = {
  agent: AgentRecord
  /** The DM on screen; null is a read-only history with no start action. */
  channelId: string | null
  /** The conversation the route names, marked in the list; null on the DM's home. */
  activeThreadId: string | null
  /**
   * `column` stands beside the conversation, as tall as the page, with its own
   * scroller; `tab` is the page's first section on a width with no room for a
   * column, and scrolls with the section it is in.
   */
  layout: 'column' | 'tab'
}

/**
 * Every authorized conversation involving the agent: start another, search them, and page
 * back through all of them.
 *
 * One component in two places, decided by the room the page has
 * (`useConversationsColumnFit`): a column on the left, under the page's header,
 * when the conversation keeps a readable width beside it, otherwise the DM's
 * first section. The rows and their order are `AgentConversationList`'s, and
 * the start is the rail column's (`AgentConversationStartButton`) in its quiet
 * row appearance — nothing here is a second copy.
 *
 * It reads as a chat app's history: New conversation and search as quiet rows,
 * then titles alone, with no rules between them. The column's plane and its
 * rows' hover and selection come from `.agent-conversations-browser` in
 * `styles.css`, a small step off each theme's own page colour.
 *
 * The search is the server's (`?q=`), so it reaches conversations no page has
 * loaded yet; while it runs the previous answer stays up rather than blanking.
 */
export const AgentConversationBrowser = ({
  activeThreadId,
  agent,
  channelId,
  layout,
}: AgentConversationBrowserProps) => {
  const { t } = useTranslation('agentConversations')
  const { t: agentT } = useTranslation('agents')
  const [search, setSearch] = useState('')
  const debouncedSearch = useDebouncedValue(search, SEARCH_DEBOUNCE_MS)
  const start = useAgentConversationStart({ activeThreadId, agentId: agent.id, channelId })
  const name = agentDisplayName(agent, agentT)

  const controls = (
    <div
      className={[
        'flex flex-col gap-0.5 px-2 pt-2 text-sm',
        // The tab scrolls with its section, so its controls stay pinned above
        // the rows they act on.
        layout === 'tab' ? 'sticky top-0 z-[var(--layer-stack)] bg-[color:var(--main)] pb-1' : 'flex-shrink-0',
      ].join(' ')}
    >
      {channelId !== null ? <AgentConversationStartButton
        appearance="row"
        control={start}
        testIds={{ button: 'agent-conversations-browser-start', nudge: 'agent-conversations-browser-nudge' }}
      /> : null}
      <label className="flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-[color:var(--tx)] hover:bg-[color:var(--conversations-row-hover)] focus-within:bg-[color:var(--conversations-row-hover)]">
        <FontAwesomeIcon aria-hidden className="h-3.5 w-3.5 flex-shrink-0 text-[color:var(--tx2)]" icon={faMagnifyingGlass} />
        <input
          aria-label={t('browser.searchLabel', { name })}
          autoComplete="off"
          className="min-w-0 flex-1 bg-transparent text-[color:var(--tx)] outline-none placeholder:text-[color:var(--tx2)]"
          data-testid="agent-conversations-browser-search"
          maxLength={CONVERSATION_SEARCH_MAX_CHARS}
          onChange={(event) => setSearch(event.target.value)}
          placeholder={t('browser.searchPlaceholder')}
          type="search"
          value={search}
        />
      </label>
    </div>
  )

  const list = (
    <div className="px-2 pb-2 text-sm">
      {layout === 'column' ? (
        <p className="px-2 pb-1 pt-4 text-xs font-medium text-[color:var(--tx3)]">{t('browser.title')}</p>
      ) : null}
      <AgentConversationList
        activeChannelId={channelId}
        activeThreadId={activeThreadId}
        agentId={agent.id}
        flash={start.nudge}
        hideEmptyRooms={channelId === null}
        showAllRooms={channelId === null}
        pageSize={AGENT_CONVERSATION_BROWSER_PAGE_SIZE}
        presentation="column"
        refetchInterval={openListCadence}
        // One history also reaches the agent’s other authorized conversations.
        roomId={null}
        search={debouncedSearch}
      />
    </div>
  )

  if (layout === 'tab') {
    return (
      <section
        aria-label={t('browser.title')}
        className="agent-conversations-browser"
        data-layout="tab"
        data-testid="agent-conversations-tab"
      >
        {controls}
        {list}
      </section>
    )
  }

  return (
    <aside
      aria-label={t('browser.title')}
      className="agent-conversations-browser flex h-full flex-shrink-0 flex-col"
      data-layout="column"
      data-testid="agent-conversations-column"
      style={{ width: AGENT_CONVERSATIONS_COLUMN_WIDTH }}
    >
      {controls}
      <div className="min-h-0 flex-1 overflow-y-auto">{list}</div>
    </aside>
  )
}
